/**
 * Electron main process: windows, menu bar, global shortcut, validated IPC,
 * desktop executors, and the task-runtime host. Holds no task state itself.
 */
import { app, globalShortcut, ipcMain, screen, session, shell } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { IPC_EVENT_OPEN_TAB, IPC_EVENT_STATE, UiTab } from '../shared/ipc';
import type { AppState, DisplayMode, Preferences, RuntimeSnapshot, ShellState } from '../shared/schemas';
import { loadConfig } from './config';
import { DesktopExecutor } from './desktop-tools';
import { makeTrustedUrlCheck, registerIpc } from './ipc';
import { resolveDataDir } from './paths';
import { RuntimeHost } from './runtime-host';
import { ShortcutManager } from './shortcut';
import { TrayController } from './tray';
import { WindowManager } from './windows';

const execFileAsync = promisify(execFile);

// ---- Data isolation must happen before anything touches userData ----------
const dataDir = resolveDataDir({
  envDir: process.env.SOMI_DATA_DIR,
  isPackaged: app.isPackaged,
  defaultUserData: app.getPath('userData'),
});
app.setPath('userData', dataDir);
app.setName('Somi');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

async function main(): Promise<void> {
  const { config, warnings } = loadConfig(dataDir, app.getAppPath());
  for (const w of warnings) console.warn(`[somi] ${w}`);

  const devUrl = !app.isPackaged ? (process.env.ELECTRON_RENDERER_URL ?? null) : null;
  const rendererFile = devUrl ? null : join(__dirname, '../renderer/index.html');
  const preload = join(__dirname, '../preload/index.cjs');
  const isTrustedUrl = makeTrustedUrlCheck(rendererFile, devUrl);

  const desktop = new DesktopExecutor(
    {
      platform: process.platform,
      openExternal: (url) => shell.openExternal(url),
      execFile: async (file, args) => void (await execFileAsync(file, args)),
    },
    { allowedApps: config.desktop.allowedApps, dryRun: config.desktop.dryRun },
  );

  const windows = new WindowManager({ file: rendererFile, devUrl, preload }, (tab) => {
    if (UiTab.safeParse(tab).success) windows.chat?.webContents.send(IPC_EVENT_OPEN_TAB, tab);
  });

  let snapshot: RuntimeSnapshot | null = null;
  const shortcuts = new ShortcutManager(globalShortcut, () => windows.toggleChat());
  const tray = new TrayController({
    openChat: (tab) => windows.showChat(tab),
    setDisplayMode: (mode) => void setDisplayMode(mode),
    quit: () => app.quit(),
  });

  const runtime = new RuntimeHost(
    join(__dirname, 'runtime.js'),
    dataDir,
    desktop,
    (s) => {
      const firstSnapshot = snapshot === null;
      snapshot = s;
      if (firstSnapshot) applyPreferences(s.preferences);
      publish();
    },
    () => publish(),
  );

  function shellState(): ShellState {
    const d = desktop.available;
    return {
      platform: process.platform,
      shortcut: shortcuts.state,
      runtimeAvailable: runtime.available,
      runtimeError: runtime.error,
      desktopToolsAvailable: d.ok,
      desktopToolsReason: d.reason,
    };
  }

  function appState(): AppState {
    return { snapshot, shell: shellState() };
  }

  function publish(): void {
    const state = appState();
    windows.broadcast(IPC_EVENT_STATE, state);
    tray.update(state, windows.displayMode);
  }

  function applyPreferences(p: Preferences): void {
    windows.applyDisplay(p.displayMode, p.companionAlwaysOnTop);
    shortcuts.apply(p.shortcut);
  }

  async function setDisplayMode(mode: DisplayMode): Promise<void> {
    windows.applyDisplay(mode, snapshot?.preferences.companionAlwaysOnTop ?? true);
    publish();
    await runtime.request({ method: 'prefs.update', params: { displayMode: mode } });
  }

  // ---- Lifecycle ------------------------------------------------------------
  app.on('second-instance', () => windows.showChat());
  app.on('activate', () => windows.showChat()); // dock click
  app.on('window-all-closed', () => {
    /* stay alive in the menu bar */
  });

  let shutdownComplete = false;
  app.on('before-quit', (event) => {
    windows.quitting = true;
    if (shutdownComplete) return;
    event.preventDefault();
    void (async () => {
      shortcuts.dispose();
      await runtime.shutdown(); // saves state; local monitoring stops here
      tray.destroy();
      shutdownComplete = true;
      app.quit();
    })();
  });

  await app.whenReady();

  // Demo mode: the app's own sessions may load only local app content.
  if (config.mode === 'demo') {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const u = details.url;
      const allowed = u.startsWith('file:') || u.startsWith('devtools:') || u.startsWith('data:') || (devUrl !== null && u.startsWith(new URL(devUrl).origin));
      if (!allowed) console.warn(`[somi] blocked network request in demo mode: ${u}`);
      callback({ cancel: !allowed });
    });
  }
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  registerIpc(
    ipcMain,
    {
      'state:get': () => appState(),
      'chat:send': (req) => runtime.request({ method: 'chat.send', params: { text: req.text } }),
      'task:control': (req) => runtime.request({ method: 'task.control', params: req }),
      'prefs:update': async (req) => {
        const prefs = await runtime.request<Preferences>({ method: 'prefs.update', params: req });
        if (req.displayMode !== undefined || req.companionAlwaysOnTop !== undefined) windows.applyDisplay(prefs.displayMode, prefs.companionAlwaysOnTop);
        return prefs;
      },
      'display:set-mode': (req) => setDisplayMode(req.mode),
      'shortcut:set': async (req) => {
        const status = shortcuts.apply(req.accelerator);
        // Persist only a shortcut that actually registered.
        if (status.registered && status.accelerator === req.accelerator) {
          await runtime.request({ method: 'prefs.update', params: { shortcut: req.accelerator } });
        }
        publish();
        return status;
      },
      'window:open-chat': () => windows.showChat(),
    },
    isTrustedUrl,
  );

  screen.on('display-removed', () => windows.ensureCompanionVisible());
  screen.on('display-metrics-changed', () => windows.ensureCompanionVisible());

  // Test hook (unpackaged builds only): occupy an accelerator in-process so the
  // real registration-failure path can be exercised end to end. On macOS a
  // conflict with *another* app does not make register() fail (DECISIONS D-011).
  const occupy = process.env.SOMI_E2E_OCCUPY_SHORTCUT;
  if (!app.isPackaged && occupy) globalShortcut.register(occupy, () => {});

  tray.create();
  windows.ensureChat();
  publish();
  await runtime.start();
  if (!runtime.available) {
    // Without the runtime, still give the user a window explaining why.
    windows.showChat();
  } else if (process.env.SOMI_OPEN_CHAT !== '0') {
    windows.showChat();
  }
  publish();
}
