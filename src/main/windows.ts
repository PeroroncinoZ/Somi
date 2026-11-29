import { BrowserWindow, screen, shell, type Rectangle } from 'electron';
import type { DisplayMode } from '../shared/schemas';

export interface RendererTarget {
  file: string | null;
  devUrl: string | null;
  preload: string;
}

const COMPANION_SIZE: Record<Exclude<DisplayMode, 'hidden'>, { width: number; height: number }> = {
  companion: { width: 200, height: 248 },
  compact: { width: 96, height: 96 },
};

function securePrefs(preload: string): Electron.WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    spellcheck: false,
  };
}

function lockDown(win: BrowserWindow): void {
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Links in chat open in the user's browser only if they are plain http(s).
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function load(win: BrowserWindow, target: RendererTarget, view: 'chat' | 'companion'): void {
  if (target.devUrl) void win.loadURL(`${target.devUrl}?view=${view}`);
  else if (target.file) void win.loadFile(target.file, { query: { view } });
}

/** True when the rectangle's centre lies on some connected display. */
function isVisibleOnSomeDisplay(bounds: Rectangle): boolean {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return screen.getAllDisplays().some(({ workArea: a }) => cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height);
}

export class WindowManager {
  chat: BrowserWindow | null = null;
  companion: BrowserWindow | null = null;
  quitting = false;
  private mode: DisplayMode = 'companion';
  private alwaysOnTop = true;

  constructor(
    private readonly target: RendererTarget,
    private readonly onOpenChatTab?: (tab: string) => void,
  ) {}

  get displayMode(): DisplayMode {
    return this.mode;
  }

  /** Creates (hidden) or reveals the chat window. Closing it only hides it. */
  ensureChat(): BrowserWindow {
    if (this.chat && !this.chat.isDestroyed()) return this.chat;
    const win = new BrowserWindow({
      width: 440,
      height: 680,
      minWidth: 360,
      minHeight: 480,
      show: false,
      title: 'Somi',
      backgroundColor: '#0b1016',
      titleBarStyle: 'hiddenInset',
      webPreferences: securePrefs(this.target.preload),
    });
    lockDown(win);
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide(); // closing chat never stops the runtime
      }
    });
    load(win, this.target, 'chat');
    this.chat = win;
    return win;
  }

  showChat(tab?: string): void {
    const win = this.ensureChat();
    if (!isVisibleOnSomeDisplay(win.getBounds())) win.center();
    const reveal = () => {
      win.show();
      win.focus();
      if (tab) this.onOpenChatTab?.(tab);
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal);
    else reveal();
  }

  toggleChat(): void {
    const win = this.ensureChat();
    if (win.isVisible() && win.isFocused()) win.hide();
    else this.showChat();
  }

  applyDisplay(mode: DisplayMode, alwaysOnTop: boolean): void {
    this.mode = mode;
    this.alwaysOnTop = alwaysOnTop;
    if (mode === 'hidden') {
      this.companion?.hide(); // hiding the character never pauses tasks
      return;
    }
    const size = COMPANION_SIZE[mode];
    const win = this.ensureCompanion();
    const b = win.getBounds();
    // Keep the bottom-right corner anchored when switching sizes.
    win.setBounds({ x: b.x + b.width - size.width, y: b.y + b.height - size.height, ...size });
    win.setAlwaysOnTop(alwaysOnTop, 'floating');
    this.ensureCompanionVisible();
    if (!win.isVisible()) win.showInactive(); // never steal focus
  }

  ensureCompanionVisible(): void {
    const win = this.companion;
    if (!win || win.isDestroyed()) return;
    if (!isVisibleOnSomeDisplay(win.getBounds())) {
      const { workArea } = screen.getPrimaryDisplay();
      const { width, height } = win.getBounds();
      win.setBounds({ x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height - 24, width, height });
    }
  }

  private ensureCompanion(): BrowserWindow {
    if (this.companion && !this.companion.isDestroyed()) return this.companion;
    const size = COMPANION_SIZE[this.mode === 'hidden' ? 'companion' : this.mode];
    const { workArea } = screen.getPrimaryDisplay();
    const win = new BrowserWindow({
      ...size,
      x: workArea.x + workArea.width - size.width - 24,
      y: workArea.y + workArea.height - size.height - 24,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: this.alwaysOnTop,
      focusable: true,
      title: 'Somi Companion',
      webPreferences: securePrefs(this.target.preload),
    });
    // Stay visible over full-screen apps without joining their Space.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lockDown(win);
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    load(win, this.target, 'companion');
    this.companion = win;
    return win;
  }

  broadcast(channel: string, payload: unknown): void {
    for (const w of [this.chat, this.companion]) {
      if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
    }
  }
}
