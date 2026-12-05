/**
 * Electron main process: windows, menu bar, global shortcut, validated IPC,
 * desktop executors, and the task-runtime host. Holds no task state itself.
 */
import { replyLanguage } from '../shared/language';
import { app, clipboard, dialog, globalShortcut, ipcMain, powerMonitor, protocol, safeStorage, screen, session, shell, systemPreferences, webContents } from 'electron';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { IPC_EVENT_FOCUS_TASK, IPC_EVENT_OPEN_TAB, IPC_EVENT_POINTER, IPC_EVENT_STATE, IPC_EVENT_VOICE_PLAY, IPC_EVENT_VOICE_STOP, UiTab } from '../shared/ipc';
import type { AppState, DisplayMode, Preferences, RuntimeSnapshot, ShellState } from '../shared/schemas';
import { checkHeadsUpTab } from './heads-up-check';
import { CalloutController } from './callouts';
import { loadConfig } from './config';
import { ART_ARG_PREFIX, ART_SCHEME, artDir, listArtStems, readArt } from './art';
import { NOT_UNDONE, wipeDataDir } from './data-reset';
import { diagnosticsZip } from './diagnostics';
import { DesktopExecutor } from './desktop-tools';
import { InstalledAppCatalog } from './installed-apps';
import { MessagesExecutor } from './messages';
import { API_KEY_PATTERN, ClaudeService } from './claude';
import { GoogleAuth, GoogleAuthError } from './google/oauth';
import { GoogleService } from './google/service';
import { SpotifyAuth, SpotifyAuthError } from './spotify/oauth';
import { SpotifyLibrary } from './spotify/library';
import { SPOTIFY_BUNDLE_ID } from '../shared/spotify';
import { SafeStorageSecretStore } from './secret-store';
import { makeTrustedUrlCheck, registerIpc } from './ipc';
import { resolveDataDir } from './paths';
import { RuntimeHost } from './runtime-host';
import { FocusMonitor } from './focus/monitor';
import { FocusDirective, FocusOpResult } from '../shared/focus';
import { ShortcutManager } from './shortcut';
import { TrayController } from './tray';
import { TuckTracker } from './tuck';
import { WindowManager } from './windows';
import { VoiceController } from './voice/controller';
import { ELEVENLABS_KEY_PATTERN } from './voice/key';
import { ElevenLabsProvider, FixtureSpeechProvider, type FetchLike } from './voice/provider';
import { FileUsageStore } from './voice/ptt';
import { VoiceService, type MicStatus } from './voice/service';
import { DEFAULT_VOICE_SETTINGS } from '../shared/voice';
import { DEFAULT_WAKE_SETTINGS, IPC_EVENT_WAKE } from '../shared/wake';
import { WakeController } from './wake/controller';
import { WakeDetectorHost } from './wake/host';

const execFileAsync = promisify(execFile);

// ---- Data isolation must happen before anything touches userData ----------
const dataDir = resolveDataDir({
  envDir: process.env.SOMI_DATA_DIR,
  isPackaged: app.isPackaged,
  defaultUserData: app.getPath('userData'),
});
app.setPath('userData', dataDir);
app.setName('Somi');
// Runtime character art for the art-free packaged build (D-034, M7): read-only, served by main.
protocol.registerSchemesAsPrivileged([{ scheme: ART_SCHEME, privileges: { standard: true, secure: true } }]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

async function main(): Promise<void> {
  // Test hook (unpackaged only): Chromium's fake microphone, optionally playing a file, stands in for the real one
  // so the wake-word pipeline can run end to end without a person or a real mic (D-068).
  const fakeMic = !app.isPackaged && process.env.SOMI_E2E_FAKE_MIC === '1';
  if (fakeMic) {
    app.commandLine.appendSwitch('use-fake-device-for-media-stream');
    const file = process.env.SOMI_E2E_FAKE_MIC_FILE;
    if (file) app.commandLine.appendSwitch('use-file-for-fake-audio-capture', file);
    // The sandboxed audio service can't read that file; in-process audio can (test builds only).
    app.commandLine.appendSwitch('disable-features', 'AudioServiceOutOfProcess,AudioServiceSandbox');
  }
  const { config, warnings } = loadConfig(dataDir, app.getAppPath());
  for (const w of warnings) console.warn(`[somi] ${w}`);

  const devUrl = !app.isPackaged ? (process.env.ELECTRON_RENDERER_URL ?? null) : null;
  const rendererFile = devUrl ? null : join(__dirname, '../renderer/index.html');
  const preload = join(__dirname, '../preload/index.cjs');
  const isTrustedUrl = makeTrustedUrlCheck(rendererFile, devUrl);

  // Installed apps are the open_app allowlist (D-060): scanned now and on demand, kept in memory only.
  const appCatalog = new InstalledAppCatalog();
  if (process.platform === 'darwin') void appCatalog.refresh().catch(() => {});
  // osascript via execFile (no shell), fixed scripts, argv only: the iMessage doorbell and Spotify (D-065).
  const runScript = (file: string, args: string[], timeoutMs: number) =>
    new Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
      execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        resolve({
          exitCode: e ? (typeof e.code === 'number' ? e.code : null) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
          timedOut: Boolean(e?.killed),
        });
      });
    });
  const desktop = new DesktopExecutor(
    {
      platform: process.platform,
      openExternal: (url) => shell.openExternal(url),
      execFile: async (file, args) => void (await execFileAsync(file, args)),
      apps: () => appCatalog.ready(),
      defaultBrowserName: () => app.getApplicationNameForProtocol('https://'),
      spotify: { find: (query) => spotifyLibrary.find(query) },
      osascript: (args, timeoutMs) => runScript('/usr/bin/osascript', args, timeoutMs),
    },
    { dryRun: config.desktop.dryRun },
  );

  const desktopAppsView = async () => {
    await appCatalog.ready();
    return {
      count: appCatalog.list().length,
      scannedAt: appCatalog.scannedAt?.toISOString() ?? null,
      browsers: await desktop.browsers(),
      defaultBrowser: app.getApplicationNameForProtocol('https://') || null,
    };
  };

  const windows = new WindowManager(
    { file: rendererFile, devUrl, preload, args: () => [`${ART_ARG_PREFIX}${listArtStems(artDir(dataDir)).join(',')}`] },
    (tab) => {
      if (UiTab.safeParse(tab).success) windows.chat?.webContents.send(IPC_EVENT_OPEN_TAB, tab);
    },
    () => {
      if (callouts.chatOpened()) publish();
    },
  );
  windows.onBubbleChange = () => publish();
  const callouts = new CalloutController(
    {
      // In bubble chat, heads-ups show in the bubbles (rendered from state) and the bubbles carry task results.
      show: () => (windows.bubblesActive ? publish() : windows.showCallout()),
      hide: () => {
        windows.hideCallout();
        publish();
      },
    },
    { now: () => new Date().toISOString(), displayMode: () => windows.displayMode, onChange: () => publish() },
  );

  let snapshot: RuntimeSnapshot | null = null;
  let openChatOnFirstSnapshot: (() => void) | null = null;
  const forcedDemo = process.env.SOMI_FORCE_DEMO === '1';
  // The runtime decides the mode at launch (saved preference unless forced to demo).
  const effectiveMode = (): 'demo' | 'live' => (snapshot?.mode === 'live' && !forcedDemo ? 'live' : 'demo');

  // Credential broker: secrets live only here, encrypted with the Keychain-backed safeStorage key.
  const secrets = new SafeStorageSecretStore(join(dataDir, 'secrets'), safeStorage);
  const googleAuth = new GoogleAuth(secrets, { fetch: globalThis.fetch, openExternal: (url) => shell.openExternal(url), now: () => Date.now() });
  const google = new GoogleService(googleAuth, globalThis.fetch, () => effectiveMode() === 'live');
  let googleError: string | null = null;
  const googleStatus = () => {
    let s = { clientConfigured: false, connected: false, email: null as string | null };
    try {
      s = googleAuth.status();
    } catch (e) {
      googleError = (e as Error).message;
    }
    return { ...s, connecting: googleAuth.connecting, error: googleError, secureStorageAvailable: secrets.available };
  };
  // Spotify (D-065): the user's own developer app, PKCE sign-in; Client ID and tokens only here, encrypted.
  const spotifyAuth = new SpotifyAuth(secrets, { fetch: globalThis.fetch, openExternal: (url) => shell.openExternal(url), now: () => Date.now() });
  const spotifyLibrary = new SpotifyLibrary(spotifyAuth, globalThis.fetch, () => effectiveMode() === 'live');
  let spotifyError: string | null = null;
  const spotifyStatus = (): ShellState['spotify'] => {
    let s = { clientConfigured: false, connected: false };
    try {
      s = spotifyAuth.status();
    } catch (e) {
      spotifyError = (e as Error).message;
    }
    return { ...s, connecting: spotifyAuth.connecting, error: spotifyError, appInstalled: appCatalog.list().some((a) => a.bundleId === SPOTIFY_BUNDLE_ID) };
  };
  const shortcuts = new ShortcutManager(globalShortcut, () => (windows.bubblesActive ? windows.toggleCompose() : windows.toggleChat()));
  const tray = new TrayController({
    openChat: (tab) => windows.showChat(tab),
    setDisplayMode: (mode) => void setDisplayMode(mode),
    setChatStyle: (style) => void setChatStyle(style),
    stopWakeWord: () => {
      const cur = snapshot?.preferences.wakeWord ?? DEFAULT_WAKE_SETTINGS;
      void runtime.request({ method: 'prefs.update', params: { wakeWord: { ...cur, enabled: false } } });
    },
    quit: () => app.quit(),
  });

  // iMessage doorbell: osascript via execFile (no shell), fixed script, argv only.
  const messages = new MessagesExecutor(
    {
      platform: process.platform,
      run: runScript,
    },
    { dryRun: config.desktop.dryRun, live: () => effectiveMode() === 'live' },
  );

  // Somi's model (M2): the key lives only here, encrypted; the client is built lazily in live mode.
  const claude = new ClaudeService({
    getKey: () => {
      try {
        return secrets.get('anthropic-api-key');
      } catch {
        return null;
      }
    },
    live: () => effectiveMode() === 'live',
  });

  // Voice (M6): ElevenLabs key only here; audio in memory only; the runtime never sees either.
  const readVoiceKey = () => {
    try {
      return secrets.get('elevenlabs-api-key');
    } catch {
      return null;
    }
  };
  const micStatus = (): MicStatus => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return 'unknown';
    const s = systemPreferences.getMediaAccessStatus('microphone');
    return s === 'granted' || s === 'denied' || s === 'restricted' || s === 'not-determined' ? s : 'unknown';
  };
  const voice: VoiceService = new VoiceService({
    live: () => effectiveMode() === 'live',
    getKey: readVoiceKey,
    secureStorageAvailable: () => secrets.available,
    settings: () => snapshot?.preferences.voice ?? DEFAULT_VOICE_SETTINGS,
    replyLanguage: () => (snapshot ? replyLanguage(snapshot.preferences.language) : 'en'),
    createProvider: (key) => new ElevenLabsProvider(key, globalThis.fetch as unknown as FetchLike),
    fixture: new FixtureSpeechProvider(),
    mic: {
      status: micStatus,
      ask: async () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : micStatus() === 'granted'),
    },
    usage: new FileUsageStore(dataDir),
    playback: {
      play: (id, audio, fixture) => {
        const win = windows.ensureChat(); // the chat window hides instead of closing, so it can always play
        if (win.isDestroyed()) return false;
        win.webContents.send(IPC_EVENT_VOICE_PLAY, { id, audio, fixture });
        return true;
      },
      stop: () => windows.broadcast(IPC_EVENT_VOICE_STOP, null),
    },
    now: () => new Date(),
    onChange: () => publish(),
    setEscapeActive: (active) => voiceControl.setEscapeActive(active),
  });
  const voiceControl: VoiceController = new VoiceController({
    voice,
    globalShortcut,
    focusInput: () => windows.focusVoiceInput(),
    sendTo: (id, channel, payload) => {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) wc.send(channel, payload);
    },
    accelerator: () => pttShortcut.state.accelerator,
    // macOS InitialKeyRepeat is in 15 ms units (default 25 → 375 ms); a held key's first repeat must never read as a second press (D-067).
    repeatGapMs: () => {
      if (process.platform !== 'darwin') return 0;
      const units = Number(systemPreferences.getUserDefault('InitialKeyRepeat', 'integer')) || 25;
      return units * 15 + 150;
    },
    publish: () => publish(),
  });
  const pttShortcut = new ShortcutManager(globalShortcut, () => void voiceControl.onPttPress());

  // "Hey Somi" (M8, D-068): a local detector in its own utility process; the companion holds the microphone.
  const wakeModelDir = app.isPackaged ? join(process.resourcesPath, 'wake') : join(app.getAppPath(), 'resources', 'wake');
  const wakeDetector = new WakeDetectorHost(join(__dirname, 'wake.js'), wakeModelDir, (id) => webContents.fromId(id), {
    onDetected: () => wake.onDetected(),
    onProblem: (message) => wake.onProblem(message),
  });
  const companionId = (): number | null => {
    const w = windows.companion;
    return w && !w.isDestroyed() ? w.webContents.id : null;
  };
  const wake: WakeController = new WakeController({
    settings: () => snapshot?.preferences.wakeWord ?? DEFAULT_WAKE_SETTINGS,
    voiceMode: () => voice.mode(),
    mic: micStatus,
    hidden: () => windows.displayMode === 'hidden',
    listenerWindow: companionId,
    voice: () => ({ capturing: voice.currentSession !== null || voice.currentPhase === 'arming', speaking: voice.currentPhase === 'speaking' }),
    detector: wakeDetector,
    send: (id, e) => {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) wc.send(IPC_EVENT_WAKE, e);
    },
    allowMic: (id) => voice.setWakeListener(id),
    wake: (id) => voiceControl.onWake(id),
    onChange: () => publish(),
    now: () => Date.now(),
    fakeMic,
  });
  // CPU while listening (percent of one core since the last sample), for Settings → Voice.
  setInterval(() => {
    const win = wake.listeningWindow;
    if (win === null) return;
    const metrics = app.getAppMetrics();
    const wc = webContents.fromId(win);
    const cpuOf = (pid: number | null | undefined) => metrics.find((m) => m.pid === pid)?.cpu.percentCPUUsage ?? 0;
    wake.setCpu({ detector: Math.round(cpuOf(wake.detectorPid) * 10) / 10, window: Math.round(cpuOf(wc?.getOSProcessId()) * 10) / 10 });
    publish();
  }, 5_000).unref();

  const runtime = new RuntimeHost(
    join(__dirname, 'runtime.js'),
    dataDir,
    desktop,
    google,
    messages,
    claude,
    (s) => {
      const firstSnapshot = snapshot === null;
      snapshot = s;
      if (firstSnapshot) applyPreferences(s.preferences);
      // First run of the installed app: the setup checklist (M7). Dev runs and tests open it from Settings.
      if (firstSnapshot && !s.preferences.setup.done && (app.isPackaged || process.env.SOMI_SHOW_SETUP === '1') && process.env.SOMI_SHOW_SETUP !== '0') {
        windows.showSetup();
      }
      if (firstSnapshot && openChatOnFirstSnapshot) {
        const open = openChatOnFirstSnapshot;
        openChatOnFirstSnapshot = null;
        open();
      }
      const events = callouts.onSnapshot(s.tasks);
      callouts.onHeadsUps(s.headsUps ?? []);
      voice.onMessages(s.messages);
      focusMonitor.setActive(focusAllowed && (s.focus?.active ?? false));
      // A real event brings a tucked Somi back out; otherwise re-check the tuck rule.
      if (events.length > 0 && tuck.release(Date.now())) windows.setTucked(false);
      else checkTuck();
      publish();
    },
    () => publish(),
  );

  // Focus guard (M9, D-074): polls only while a rule or session is on; never in dry-run (e2e) or off macOS.
  const focusAllowed = process.platform === 'darwin' && !config.desktop.dryRun;
  let blockNote: string | null = null;
  const focusMonitor = new FocusMonitor({
    exec: runScript,
    idleState: () => powerMonitor.getSystemIdleState(60),
    ownPid: process.pid,
    hidden: () => windows.displayMode === 'hidden',
    observe: async (obs) => {
      const res = FocusDirective.safeParse(await runtime.request({ method: 'focus.observe', params: obs }).catch(() => null));
      return res.success ? res.data : null;
    },
    allow: async (req) => {
      const res = FocusOpResult.safeParse(await runtime.request({ method: 'focus.allow', params: req }).catch(() => null));
      return res.success ? res.data : { ok: false, error: 'Somi could not record that right now.' };
    },
    bubble: (text) => {
      callouts.nag(text, text.includes('\n') ? 20_000 : 9000);
      publish();
    },
    speak: (text) => voice.speakLine(text),
    showBlock: (_view, bounds) => {
      windows.showBlock(bounds);
      publish();
    },
    hideBlock: () => {
      blockNote = null;
      windows.hideBlock();
      publish();
    },
    blockFocused: () => windows.blockFocused,
    onStatus: () => publish(),
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
  });

  // Somi tucks into the screen edge after a long stretch of continuous use.
  // Reads real OS idle time; never a model or decorative loop.
  const tuck = new TuckTracker();
  function checkTuck(): void {
    if (!snapshot) return;
    const res = tuck.tick({
      now: Date.now(),
      idleSeconds: powerMonitor.getSystemIdleTime(),
      minutes: snapshot.preferences.tuckAfterMinutes,
      displayMode: windows.displayMode,
      needsYou: snapshot.characterState === 'needs-input',
    });
    if (res) {
      windows.setTucked(res === 'tuck');
      publish();
    }
  }
  setInterval(checkTuck, 30_000).unref();

  // Pointer offset for the head turn and the hover label: position only, sent
  // only to the companion window, only while it is showing (not peeking).
  let lastPointer = '';
  setInterval(() => {
    const w = windows.companion;
    if (!w || w.isDestroyed() || !w.isVisible() || windows.peeking) return;
    const pt = screen.getCursorScreenPoint();
    const b = w.getBounds();
    const msg = { dx: Math.round(pt.x - (b.x + b.width / 2)), dy: Math.round(pt.y - (b.y + b.height * 0.25)) };
    const key = `${msg.dx},${msg.dy}`;
    if (key === lastPointer) return;
    lastPointer = key;
    w.webContents.send(IPC_EVENT_POINTER, msg);
  }, 120).unref();

  function shellState(): ShellState {
    const d = desktop.available;
    return {
      platform: process.platform,
      shortcut: shortcuts.state,
      runtimeAvailable: runtime.available,
      runtimeError: runtime.error,
      desktopToolsAvailable: d.ok,
      desktopToolsReason: d.reason,
      effectiveMode: effectiveMode(),
      forcedDemo,
      google: googleStatus(),
      spotify: spotifyStatus(),
      model: { configured: claude.status().configured, secureStorageAvailable: secrets.available },
      notices: callouts.notices,
      unseenDone: callouts.unseenDone as ShellState['unseenDone'],
      callout: callouts.current,
      companion: { peekSide: windows.peekSide, tucked: windows.isTucked, dash: windows.dash },
      bubble: { side: windows.bubbleSide, composing: windows.composing },
      voice: (voice.setPttStatus(pttShortcut.state), voice.status()),
      wake: wake.update(),
      focus: { block: focusMonitor.currentBlock, blockNote, ...focusMonitor.status },
      app: appStatus(),
    };
  }

  /** Launch at login (M7) applies to the installed app only; macOS 13+ may ask for approval in System Settings. */
  function appStatus(): ShellState['app'] {
    const supported = app.isPackaged && process.platform === 'darwin';
    let launchAtLogin = false;
    let loginItemNote: string | null = supported ? null : 'Only the installed Somi.app can open at login.';
    if (supported) {
      const s = app.getLoginItemSettings();
      launchAtLogin = s.openAtLogin;
      if (s.status === 'requires-approval') loginItemNote = 'macOS needs you to allow Somi in System Settings → General → Login Items.';
    }
    return { packaged: app.isPackaged, version: app.getVersion(), launchAtLogin, loginItemSupported: supported, loginItemNote, artInstalled: listArtStems(artDir(dataDir)).length > 0 };
  }

  function diagnosticErrors(): string[] {
    return [runtime.error, googleError, voice.status().message, snapshot?.headsUpWatch?.message ?? null].filter((e): e is string => typeof e === 'string' && e.length > 0);
  }

  async function exportDiagnostics(): Promise<{ saved: boolean }> {
    const stamp = new Date().toISOString().slice(0, 10);
    const res = await dialog.showSaveDialog({ title: 'Export Somi diagnostics', defaultPath: join(app.getPath('desktop'), `Somi-diagnostics-${stamp}.zip`), filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (res.canceled || !res.filePath) return { saved: false };
    const zip = diagnosticsZip({
      now: new Date(),
      versions: { app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, macOS: process.getSystemVersion(), arch: process.arch },
      packaged: app.isPackaged,
      shell: shellState(),
      snapshot,
      mainErrors: diagnosticErrors(),
    });
    await writeFile(res.filePath, zip, { mode: 0o600 });
    return { saved: true };
  }

  async function deleteAllData(): Promise<{ deleted: boolean }> {
    const choice = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Delete everything', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'Delete all Somi data on this Mac?',
      detail:
        'This removes chat history, tasks, settings, the stored Claude, ElevenLabs and Google credentials, and voice usage, then restarts Somi. Character art stays. ' +
        `It can't be undone. ${NOT_UNDONE}`,
    });
    if (choice.response !== 0) return { deleted: false };
    // Best effort: ask Google to revoke Somi's access while the tokens still exist.
    await Promise.race([googleAuth.disconnect().catch(() => null), new Promise((r) => setTimeout(r, 5000))]);
    voice.stopSpeaking();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: false });
    await runtime.shutdown();
    await session.defaultSession.clearStorageData().catch(() => {});
    wipeDataDir(dataDir, undefined, homedir());
    windows.quitting = true;
    app.relaunch();
    app.exit(0);
    return { deleted: true };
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
    windows.applyDisplay(p.displayMode, p.companionAlwaysOnTop, p.companionStyle);
    windows.setChatStyle(p.chatStyle);
    shortcuts.apply(p.shortcut);
    pttShortcut.apply(p.voice.pttShortcut);
  }

  async function setChatStyle(style: Preferences['chatStyle']): Promise<void> {
    windows.setChatStyle(style);
    publish();
    await runtime.request({ method: 'prefs.update', params: { chatStyle: style } });
  }

  async function setDisplayMode(mode: DisplayMode): Promise<void> {
    if (mode !== 'companion' && tuck.release(Date.now())) windows.setTucked(false);
    windows.applyDisplay(mode, snapshot?.preferences.companionAlwaysOnTop ?? true, snapshot?.preferences.companionStyle);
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
      pttShortcut.dispose();
      voiceControl.dispose();
      wake.dispose();
      await runtime.shutdown(); // saves state; local monitoring stops here
      tray.destroy();
      shutdownComplete = true;
      app.quit();
    })();
  });

  await app.whenReady();

  // Somi's windows load only local app content in every mode. Live Google
  // calls are made by main's broker, never by a renderer.
  void config;
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url;
    const allowed =
      u.startsWith('file:') || u.startsWith('devtools:') || u.startsWith('data:') || u.startsWith(`${ART_SCHEME}:`) || (devUrl !== null && u.startsWith(new URL(devUrl).origin));
    if (!allowed) console.warn(`[somi] blocked renderer network request: ${u}`);
    callback({ cancel: !allowed });
  });
  protocol.handle(ART_SCHEME, (req) => {
    const png = readArt(artDir(dataDir), req.url);
    return png ? new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } }) : new Response(null, { status: 404 });
  });
  // The wake word pauses while the screen is locked or the Mac sleeps (D-068).
  for (const ev of ['lock-screen', 'unlock-screen', 'suspend', 'resume'] as const)
    powerMonitor.on(ev as 'suspend', () => {
      wake.setSystem(ev);
      focusMonitor.setSystem(ev);
    });
  // A reloaded companion has lost its stream: open it again.
  app.on('web-contents-created', (_e, wc) => wc.on('did-finish-load', () => wc.id === companionId() && wake.windowReloaded()));
  // Everything is denied except audio-only capture for a session main armed (push-to-talk, a held mic button, or a wake-word recording),
  // and the companion's wake-word stream while "Hey Somi" is on and listening.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    callback(voice.permitMedia(wc.id, permission, mediaTypes));
  });

  registerIpc(
    ipcMain,
    {
      'state:get': () => appState(),
      'chat:send': (req) => {
        // A message that is exactly the transcript just made carries Scribe's detected language (D-076).
        const v = voice.takeVoiceLanguage(req.text);
        return runtime.request({ method: 'chat.send', params: v ? { text: req.text, voice: v } : { text: req.text } });
      },
      'task:control': (req) => runtime.request({ method: 'task.control', params: req }),
      'prefs:update': async (req) => {
        const prefs = await runtime.request<Preferences>({ method: 'prefs.update', params: req });
        if (req.tuckAfterMinutes !== undefined && tuck.release(Date.now())) windows.setTucked(false);
        if (req.displayMode !== undefined || req.companionAlwaysOnTop !== undefined || req.companionStyle !== undefined) {
          windows.applyDisplay(prefs.displayMode, prefs.companionAlwaysOnTop, prefs.companionStyle);
        }
        if (req.chatStyle !== undefined) windows.setChatStyle(prefs.chatStyle);
        if (req.voice !== undefined && !prefs.voice.speakReplies) voice.stopSpeaking();
        publish();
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
      'task:resolve': (req) => runtime.request({ method: 'task.resolve', params: req }),
      'routines:update': async (req) => {
        const prefs = await runtime.request<Preferences>({ method: 'routines.update', params: req });
        publish();
        return prefs.routines;
      },
      'routines:run': (req) => runtime.request({ method: 'routines.run', params: req }),
      'model:import-key': async () => {
        // The key goes clipboard → main → Keychain-encrypted file; it never enters the renderer.
        if (!secrets.available) throw new Error('macOS secure storage is unavailable; Somi will not store the key.');
        const text = (await clipboard.readText()).trim();
        if (!API_KEY_PATTERN.test(text)) throw new Error('The clipboard does not hold an Anthropic API key (it starts with sk-ant-). Copy the key from console.anthropic.com, then try again.');
        secrets.set('anthropic-api-key', text);
        clipboard.clear(); // don't leave the key on the clipboard
        publish();
        return { configured: true };
      },
      'headsups:check-tab': async (req) => {
        if (effectiveMode() !== 'live') throw new Error('Checking the tab needs live mode.');
        const sheet = snapshot?.preferences.muse.spreadsheetId;
        if (!sheet) throw new Error('Set the task sheet first (Settings → Muse bridge).');
        return checkHeadsUpTab(google, sheet, req.tabName);
      },
      'model:clear-key': () => {
        secrets.delete('anthropic-api-key');
        publish();
        return { configured: false };
      },
      'google:import-client': async () => {
        if (!secrets.available) throw new Error('macOS secure storage is unavailable; Somi will not store credentials.');
        const parent = windows.chat ?? undefined;
        const pick = await (parent
          ? dialog.showOpenDialog(parent, { title: 'Choose your Google OAuth client file (Desktop app)', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
          : dialog.showOpenDialog({ title: 'Choose your Google OAuth client file (Desktop app)', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] }));
        if (pick.canceled || !pick.filePaths[0]) return { imported: false };
        let json: unknown;
        try {
          json = JSON.parse(await readFile(pick.filePaths[0], 'utf8'));
        } catch {
          throw new Error('That file is not valid JSON.');
        }
        const res = googleAuth.importClient(json);
        googleError = null;
        publish();
        return { imported: true, clientIdHint: res.clientIdHint };
      },
      'google:connect': async () => {
        if (effectiveMode() !== 'live') throw new Error('Switch to live mode (and relaunch) before connecting Google.');
        googleError = null;
        const pending = googleAuth.connect();
        publish(); // show "connecting"
        try {
          const res = await pending;
          if (!res.scopesOk) googleError = 'Sheets or Gmail-send permission was not granted. Disconnect and connect again, allowing both.';
          return res;
        } catch (e) {
          googleError = e instanceof GoogleAuthError ? e.message : 'Google sign-in failed.';
          throw new Error(googleError, { cause: e });
        } finally {
          publish();
        }
      },
      'google:disconnect': async () => {
        googleAuth.cancelConnect();
        const res = await googleAuth.disconnect();
        googleError = res.revoked ? null : 'Local tokens deleted, but Google could not be reached to revoke access. Remove Somi at myaccount.google.com/permissions.';
        publish();
        return res;
      },
      'spotify:set-client': (req) => {
        if (!secrets.available) throw new Error('macOS secure storage is unavailable; Somi will not store Spotify sign-in details.');
        try {
          spotifyAuth.setClientId(req.clientId);
        } catch (e) {
          throw new Error(e instanceof SpotifyAuthError ? e.message : 'Not a Spotify Client ID.', { cause: e });
        }
        spotifyLibrary.clear();
        spotifyError = null;
        publish();
        return { configured: true };
      },
      'spotify:connect': async () => {
        if (effectiveMode() !== 'live') throw new Error('Switch to live mode (and relaunch) before connecting Spotify.');
        spotifyError = null;
        const pending = spotifyAuth.connect();
        publish();
        try {
          await pending;
          spotifyLibrary.clear();
          return { connected: true };
        } catch (e) {
          spotifyError = e instanceof SpotifyAuthError ? e.message : 'Spotify sign-in failed.';
          throw new Error(spotifyError, { cause: e });
        } finally {
          publish();
        }
      },
      'spotify:disconnect': (req) => {
        spotifyAuth.cancelConnect();
        if (req.forgetClient) spotifyAuth.forget();
        else spotifyAuth.disconnect();
        spotifyLibrary.clear();
        spotifyError = null;
        publish();
        return { connected: false };
      },
      'muse:check-sheet': async (req) => {
        if (effectiveMode() !== 'live') throw new Error('Checking the sheet needs live mode.');
        return google.checkSheet(req.spreadsheet, req.sheetName);
      },
      'app:relaunch': () => {
        app.relaunch();
        app.quit();
      },
      'task:open': (req) => {
        callouts.open(req.taskId);
        publish();
        windows.showChat('tasks', (win) => win.webContents.send(IPC_EVENT_FOCUS_TASK, req.taskId));
      },
      'callout:dismiss': (req) => {
        callouts.dismiss(req.id);
        publish();
      },
      'companion:drag': (req) => {
        const res = windows.dragCompanion(req.phase, req.x, req.y);
        if (req.phase === 'end' && res.moved) publish(); // peek side may have changed
        return res;
      },
      'companion:hit': (req) => windows.setCompanionHover(req.over),
      'companion:jump': async (req) => {
        if (windows.displayMode !== 'companion') return;
        await windows.dashToEdge(req.animate, publish);
        await setDisplayMode('compact');
      },
      'bubble:layout': (req) => windows.setBubbleHeight(req.height),
      'bubble:compose': (req) => {
        windows.setComposing(req.open);
        publish();
      },
      'voice:begin': async (_req, ctx) => {
        const state = ctx.senderId === null ? null : windows.windowState(ctx.senderId);
        if (ctx.senderId === null || !state) throw new Error('Unknown window.');
        const res = await voice.beginCapture('button', { webContentsId: ctx.senderId, senderVisible: state.visible, senderFocused: state.focused });
        if (res.ok) voiceControl.buttonSessionStarted(res.value.sessionId, res.value.maxMs);
        publish();
        return res;
      },
      'voice:transcribe': async (req) => {
        const res = await voice.transcribe(req);
        publish();
        return res;
      },
      'voice:cancel': (req) => {
        voice.cancelCapture(req.sessionId);
        publish();
      },
      'voice:stop': () => {
        voice.stopSpeaking();
        publish();
      },
      'voice:playback': (req) => voice.playbackEnded(req.id, req.state === 'error'),
      'voice:import-key': async () => {
        // clipboard → main → Keychain-encrypted file; the key never enters the renderer.
        if (!secrets.available) throw new Error('macOS secure storage is unavailable; Somi will not store the key.');
        const text = (await clipboard.readText()).trim();
        if (!ELEVENLABS_KEY_PATTERN.test(text)) throw new Error('The clipboard does not hold an ElevenLabs API key. Copy it from elevenlabs.io → Developers → API keys, then try again.');
        secrets.set('elevenlabs-api-key', text);
        clipboard.clear();
        voice.keyChanged();
        return { configured: true };
      },
      'voice:clear-key': () => {
        secrets.delete('elevenlabs-api-key');
        voice.stopSpeaking();
        voice.keyChanged();
        return { configured: false };
      },
      'voice:test-key': () => voice.testKey(),
      'wake:set': async (req) => {
        // Turning it on is the moment to ask macOS for the microphone (first time only).
        if (req.enabled && effectiveMode() === 'live' && micStatus() === 'not-determined' && process.platform === 'darwin') {
          await systemPreferences.askForMediaAccess('microphone');
        }
        await runtime.request({ method: 'prefs.update', params: { wakeWord: req } });
        publish();
        return wake.status();
      },
      'voice:preview': () => voice.preview(),
      'setup:open': () => windows.showSetup(),
      'setup:close': () => windows.closeSetup(),
      'window:open-settings': () => windows.showChat('settings'),
      'app:set-login-item': (req) => {
        if (!app.isPackaged) throw new Error('Only the installed Somi.app can open at login.');
        app.setLoginItemSettings({ openAtLogin: req.open });
        publish();
        return appStatus();
      },
      'app:export-diagnostics': () => exportDiagnostics(),
      'app:delete-all-data': () => deleteAllData(),
      'focus:update': (req) => runtime.request({ method: 'focus.update', params: req }),
      'focus:block': async (req) => {
        let message: string;
        if (req.action === 'type') {
          windows.focusBlock();
          return null;
        }
        if (req.action === 'close_tab') message = (await focusMonitor.closeTab()).message;
        else {
          const res = req.action === 'snooze' ? await focusMonitor.snooze() : await focusMonitor.school(req.reason);
          message = res.ok ? res.message : res.error;
          if (res.ok) callouts.nag(message);
        }
        blockNote = focusMonitor.currentBlock ? message : null;
        publish();
        return { message };
      },
      'desktop:apps': async () => desktopAppsView(),
      'desktop:refresh-apps': async () => {
        await appCatalog.refresh();
        return desktopAppsView();
      },
      'voice:list-voices': () => voice.listVoices(),
      'voice:set-ptt': async (req) => {
        const status = pttShortcut.apply(req.accelerator);
        if (status.registered && status.accelerator === req.accelerator && snapshot) {
          await runtime.request({ method: 'prefs.update', params: { voice: { ...snapshot.preferences.voice, pttShortcut: req.accelerator } } });
        }
        publish();
        return status;
      },
      'companion:untuck': () => {
        tuck.release(Date.now());
        windows.setTucked(false);
        publish();
      },
    },
    isTrustedUrl,
  );

  screen.on('display-added', () => windows.onDisplayChange());
  screen.on('display-removed', () => windows.onDisplayChange());
  screen.on('display-metrics-changed', () => windows.onDisplayChange());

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
    // In bubble chat, Somi's bubbles are the way in: decide once the saved preferences have arrived.
    const decide = () => {
      if ((snapshot as RuntimeSnapshot | null)?.preferences.chatStyle !== 'bubbles') windows.showChat();
    };
    if (snapshot) decide();
    else openChatOnFirstSnapshot = decide;
    setTimeout(() => {
      const open = openChatOnFirstSnapshot; // still no snapshot: open chat anyway
      openChatOnFirstSnapshot = null;
      open?.();
    }, 5000).unref();
  }
  publish();
}
