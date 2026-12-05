import { app, BrowserWindow, screen, shell, type Rectangle } from 'electron';
import type { CompanionStyle, DisplayMode } from '../shared/schemas';
import { BUBBLE_WIDTH, bubbleBounds } from './bubble-layout';
import { DASH_MS, dashSpan, nearestSide, peekBounds, type PeekSide } from './peek';

export interface RendererTarget {
  file: string | null;
  devUrl: string | null;
  preload: string;
  /** Launch arguments for the sandboxed preload (e.g. which runtime art files exist, M7). */
  args?: () => string[];
}

const COMPANION_SIZE: Record<CompanionStyle, { width: number; height: number }> = {
  character: { width: 260, height: 360 },
  box: { width: 200, height: 248 },
};
const DRAG_THRESHOLD = 4;
const CALLOUT_SIZE = { width: 380, height: 132 };
const GAP = 8;

function securePrefs(target: RendererTarget): Electron.WebPreferences {
  return {
    preload: target.preload,
    additionalArguments: target.args?.() ?? [],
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

function load(win: BrowserWindow, target: RendererTarget, view: 'chat' | 'companion' | 'callout' | 'bubble' | 'setup' | 'block'): void {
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
  callout: BrowserWindow | null = null;
  /** Focus guard's blocking screen (D-074): over the browser's front window only. */
  block: BrowserWindow | null = null;
  /** Speech-bubble chat beside the companion (D-053). */
  bubble: BrowserWindow | null = null;
  quitting = false;
  private chatStyle: 'window' | 'bubbles' = 'window';
  private bubbleHeight = 0;
  /** The type-here bubble is open (the only time the bubble window takes focus). */
  composing = false;
  bubbleSide: 'left' | 'right' = 'left';
  /** Called when the bubble side or compose state changes (both are in shell state). */
  onBubbleChange?: () => void;
  private mode: DisplayMode = 'companion';
  style: CompanionStyle = 'character';
  private alwaysOnTop = true;
  private tucked = false;
  /** Set while the companion peeks from an edge (Compact, or tucked). */
  peekSide: PeekSide | null = null;
  /** Companion bounds to return to after peeking. */
  private restore: Rectangle | null = null;
  /** Where a dash to the edge started: the position to return to after peeking. */
  private jumpFrom: Rectangle | null = null;
  /** Set only while the dash plays (renderer draws the streaks from it). */
  dash: { side: PeekSide; offsetX: number; targetX: number; width: number } | null = null;
  private drag: { win: { x: number; y: number }; pt: { x: number; y: number }; moved: boolean } | null = null;
  private hovering = false;

  constructor(
    private readonly target: RendererTarget,
    private readonly onOpenChatTab?: (tab: string) => void,
    private readonly onChatFocus?: () => void,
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
      backgroundColor: '#0e0b16',
      titleBarStyle: 'hiddenInset',
      webPreferences: securePrefs(this.target),
    });
    lockDown(win);
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide(); // closing chat never stops the runtime
      }
    });
    win.on('focus', () => this.onChatFocus?.());
    load(win, this.target, 'chat');
    this.chat = win;
    return win;
  }

  /** First-run setup checklist (M7): a small normal window; closing it really closes it. */
  setup: BrowserWindow | null = null;
  showSetup(): void {
    if (this.setup && !this.setup.isDestroyed()) {
      this.setup.show();
      this.setup.focus();
      return;
    }
    const win = new BrowserWindow({
      width: 520,
      height: 700,
      minWidth: 440,
      minHeight: 520,
      show: false,
      title: 'Set up Somi',
      backgroundColor: '#0e0b16',
      titleBarStyle: 'hiddenInset',
      webPreferences: securePrefs(this.target),
    });
    lockDown(win);
    win.on('closed', () => {
      if (this.setup === win) this.setup = null;
    });
    win.once('ready-to-show', () => {
      win.center();
      win.show();
      win.focus();
    });
    load(win, this.target, 'setup');
    this.setup = win;
  }

  closeSetup(): void {
    if (this.setup && !this.setup.isDestroyed()) this.setup.close();
  }

  showChat(tab?: string, then?: (win: BrowserWindow) => void): void {
    const win = this.ensureChat();
    if (!isVisibleOnSomeDisplay(win.getBounds())) win.center();
    const reveal = () => {
      win.show();
      win.focus();
      if (tab) this.onOpenChatTab?.(tab);
      then?.(win);
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal);
    else reveal();
  }

  toggleChat(): void {
    const win = this.ensureChat();
    if (win.isVisible() && win.isFocused()) win.hide();
    else this.showChat();
  }

  /** Bubble chat is in use: bubbles mode with the companion on screen (Hidden stays hidden). */
  get bubblesActive(): boolean {
    return this.chatStyle === 'bubbles' && this.mode !== 'hidden';
  }

  setChatStyle(style: 'window' | 'bubbles'): void {
    if (style === this.chatStyle) return;
    this.chatStyle = style;
    if (style === 'bubbles') this.hideCallout(); // heads-ups move into the bubbles
    else this.composing = false;
    this.updateBubble();
  }

  /** The bubble renderer reports the height its bubbles need (0 = nothing to show). */
  setBubbleHeight(height: number): void {
    this.bubbleHeight = height;
    this.updateBubble();
  }

  /** Opens (and focuses: the user asked for it) or closes the type-here bubble. */
  setComposing(open: boolean): void {
    if (open && !this.bubblesActive) return;
    if (open === this.composing) {
      if (open) this.focusBubble();
      return;
    }
    this.composing = open;
    this.updateBubble();
    if (open) this.focusBubble();
    this.onBubbleChange?.();
  }

  toggleCompose(): void {
    const focused = this.bubble && !this.bubble.isDestroyed() && this.bubble.isFocused();
    this.setComposing(!(this.composing && focused));
  }

  private focusBubble(): void {
    const win = this.ensureBubble();
    const reveal = () => {
      win.show();
      win.focus();
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', reveal);
    else reveal();
  }

  /** Shows the bubble window (never taking focus) while it has something to show, beside the companion. */
  private updateBubble(): void {
    const companion = this.companion;
    // The window exists (hidden) whenever bubble chat is on, so its page can render and report a height.
    if (this.bubblesActive) this.ensureBubble();
    const want = this.bubblesActive && (this.bubbleHeight > 0 || this.composing) && companion !== null && !companion.isDestroyed() && companion.isVisible();
    if (!want) {
      this.composing = this.composing && this.bubblesActive;
      if (this.bubble && !this.bubble.isDestroyed() && this.bubble.isVisible()) this.bubble.hide();
      return;
    }
    const win = this.ensureBubble();
    this.positionBubble();
    win.setAlwaysOnTop(true, 'floating');
    if (!win.isVisible()) win.showInactive();
  }

  private positionBubble(): void {
    const win = this.bubble;
    const companion = this.companion;
    if (!win || win.isDestroyed() || !companion || companion.isDestroyed()) return;
    const anchor = companion.getBounds();
    const area = screen.getDisplayMatching(anchor).workArea;
    const { bounds, side } = bubbleBounds(anchor, area, this.bubbleHeight, this.peeking);
    win.setBounds(bounds);
    if (side !== this.bubbleSide) {
      this.bubbleSide = side;
      this.onBubbleChange?.();
    }
  }

  private ensureBubble(): BrowserWindow {
    if (this.bubble && !this.bubble.isDestroyed()) return this.bubble;
    const win = new BrowserWindow({
      width: BUBBLE_WIDTH,
      height: 80,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true, // focused only when the user opens the type-here bubble
      title: 'Somi Bubbles',
      webPreferences: { ...securePrefs(this.target), backgroundThrottling: false },
    });
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lockDown(win);
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    load(win, this.target, 'bubble');
    this.bubble = win;
    return win;
  }

  get peeking(): boolean {
    return this.mode === 'compact' || (this.mode === 'companion' && this.tucked);
  }

  get isTucked(): boolean {
    return this.tucked && this.mode === 'companion';
  }

  applyDisplay(mode: DisplayMode, alwaysOnTop: boolean, style: CompanionStyle = this.style): void {
    this.mode = mode;
    this.alwaysOnTop = alwaysOnTop;
    this.style = style;
    this.layout();
  }

  /** Somi tucks into (or comes back out of) the nearest screen edge while you work. */
  setTucked(tucked: boolean): void {
    if (tucked === this.tucked) return;
    this.tucked = tucked;
    this.layout();
  }

  private layout(): void {
    if (this.mode === 'hidden') {
      this.companion?.hide(); // hiding the character never pauses tasks
      this.hideCallout(); // Hidden means hidden: no callouts either
      this.updateBubble(); // nor bubbles
      return;
    }
    const win = this.ensureCompanion();
    const b = win.getBounds();
    if (this.peeking) {
      const from = this.jumpFrom ?? b;
      this.jumpFrom = null;
      const fromArea = screen.getDisplayMatching(from).workArea;
      if (!this.peekSide) {
        this.restore = from;
        this.peekSide = nearestSide(from.x + from.width / 2, fromArea);
      }
      win.setBounds(peekBounds(this.peekSide, fromArea, from.y + from.height / 2));
    } else {
      const size = COMPANION_SIZE[this.style];
      const base = this.peekSide && this.restore ? this.restore : b;
      this.peekSide = null;
      this.restore = null;
      // Keep the bottom-right corner anchored when switching sizes.
      win.setBounds({ x: base.x + base.width - size.width, y: base.y + base.height - size.height, ...size });
    }
    win.setAlwaysOnTop(this.alwaysOnTop, 'floating');
    this.ensureCompanionVisible();
    this.updateMouseIgnore();
    if (!win.isVisible()) win.showInactive(); // never steal focus
    this.updateBubble();
  }

  ensureCompanionVisible(): void {
    const win = this.companion;
    if (!win || win.isDestroyed()) return;
    if (isVisibleOnSomeDisplay(win.getBounds())) return;
    const { workArea } = screen.getPrimaryDisplay();
    if (this.peekSide) {
      win.setBounds(peekBounds(this.peekSide, workArea, workArea.y + workArea.height - 200));
      return;
    }
    const { width, height } = win.getBounds();
    win.setBounds({ x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height - 24, width, height });
  }

  /**
   * Double-click dash (after the reference clip): the window stretches across
   * to the edge for DASH_MS while the renderer shoots red streaks along it,
   * then the caller switches to Compact and the peek materializes. Without
   * animation it only records where Somi started.
   */
  async dashToEdge(animate: boolean, publish: () => void): Promise<void> {
    const win = this.companion;
    if (!win || win.isDestroyed() || this.peeking || this.mode === 'hidden') return;
    const start = win.getBounds();
    this.jumpFrom = start;
    if (!animate) return;
    const area = screen.getDisplayMatching(start).workArea;
    const side = nearestSide(start.x + start.width / 2, area);
    const span = dashSpan(start, peekBounds(side, area, start.y + start.height / 2));
    this.dash = { side, offsetX: span.offsetX, targetX: span.targetX, width: span.bounds.width };
    publish(); // renderer switches to the dash layer before the window grows
    win.setIgnoreMouseEvents(true); // the span never blocks clicks
    win.setBounds(span.bounds);
    await new Promise((r) => setTimeout(r, DASH_MS));
    this.dash = null;
  }

  /**
   * Moves the companion with the pointer (screen coordinates from the
   * renderer). Returns whether it moved, so a press without movement is a click.
   * A peeking companion snaps back to the nearest edge on release.
   */
  dragCompanion(phase: 'start' | 'move' | 'end', x: number, y: number): { moved: boolean } {
    const win = this.companion;
    if (!win || win.isDestroyed()) return { moved: false };
    if (phase === 'start') {
      const [wx, wy] = win.getPosition() as [number, number];
      this.drag = { win: { x: wx, y: wy }, pt: { x, y }, moved: false };
      this.updateMouseIgnore();
      return { moved: false };
    }
    const d = this.drag;
    if (!d) return { moved: false };
    const dx = x - d.pt.x;
    const dy = y - d.pt.y;
    if (Math.abs(dx) + Math.abs(dy) >= DRAG_THRESHOLD) d.moved = true;
    if (d.moved) {
      win.setPosition(Math.round(d.win.x + dx), Math.round(d.win.y + dy));
      this.positionBubble(); // the bubbles follow Somi
    }
    if (phase === 'move') return { moved: d.moved };
    this.drag = null;
    if (d.moved && this.peekSide) {
      const b = win.getBounds();
      const area = screen.getDisplayMatching(b).workArea;
      this.peekSide = nearestSide(b.x + b.width / 2, area);
      win.setBounds(peekBounds(this.peekSide, area, b.y + b.height / 2));
    }
    this.ensureCompanionVisible();
    this.updateMouseIgnore();
    this.positionBubble();
    return { moved: d.moved };
  }

  /** The free-standing character lets clicks through everywhere except the figure itself. */
  setCompanionHover(over: boolean): void {
    this.hovering = over;
    this.updateMouseIgnore();
  }

  private updateMouseIgnore(): void {
    const win = this.companion;
    if (!win || win.isDestroyed()) return;
    const ignore = Boolean(this.dash) || (this.style === 'character' && !this.peeking && !this.hovering && !this.drag);
    if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }

  /**
   * Shows a callout banner beside the companion, on the companion's display,
   * without taking focus (the window is not focusable at all).
   */
  showCallout(): void {
    if (this.mode === 'hidden') return;
    const win = this.ensureCallout();
    win.setBounds(this.calloutBounds());
    win.setAlwaysOnTop(true, 'floating');
    // The window renders the banner from app state (shell.callout), so there is no load race.
    if (!win.isVisible()) win.showInactive();
  }

  hideCallout(): void {
    if (this.callout && !this.callout.isDestroyed()) this.callout.hide();
  }

  private calloutBounds(): Rectangle {
    const { width, height } = CALLOUT_SIZE;
    const anchor = this.companion && !this.companion.isDestroyed() && this.companion.isVisible() ? this.companion.getBounds() : null;
    const display = anchor ? screen.getDisplayMatching(anchor) : screen.getPrimaryDisplay();
    const a = display.workArea;
    if (!anchor) return { x: a.x + a.width - width - 24, y: a.y + a.height - height - 24, width, height };
    // Prefer the left of the companion; flip to the right when there's no room.
    let x = anchor.x - width - GAP;
    if (x < a.x) x = anchor.x + anchor.width + GAP;
    x = Math.min(Math.max(x, a.x), a.x + a.width - width);
    const y = Math.min(Math.max(anchor.y + anchor.height - height, a.y), a.y + a.height - height);
    return { x, y, width, height };
  }

  private ensureCallout(): BrowserWindow {
    if (this.callout && !this.callout.isDestroyed()) return this.callout;
    const win = new BrowserWindow({
      ...CALLOUT_SIZE,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false, // a callout must never steal focus
      title: 'Somi Callout',
      webPreferences: securePrefs(this.target),
    });
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lockDown(win);
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    load(win, this.target, 'callout');
    this.callout = win;
    return win;
  }

  /**
   * Shows the blocking screen exactly over the browser's front window (or its
   * display when the browser gave no bounds), above full-screen apps, without
   * taking focus: Cmd-Tab and other apps keep working.
   */
  showBlock(bounds: Rectangle | null): void {
    const win = this.ensureBlock();
    const target = bounds ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
    const current = win.getBounds();
    if (current.x !== target.x || current.y !== target.y || current.width !== target.width || current.height !== target.height) win.setBounds(target);
    win.setAlwaysOnTop(true, 'screen-saver');
    if (!win.isVisible()) win.showInactive();
  }

  hideBlock(): void {
    if (!this.block || this.block.isDestroyed()) return;
    this.block.setFocusable(false);
    this.block.hide();
  }

  /** Typing a "for school" reason needs the keyboard: focusable until it loses focus. */
  focusBlock(): void {
    const win = this.block;
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    win.setFocusable(true);
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
  }

  get blockFocused(): boolean {
    return this.block !== null && !this.block.isDestroyed() && this.block.isVisible() && this.block.isFocused();
  }

  private ensureBlock(): BrowserWindow {
    if (this.block && !this.block.isDestroyed()) return this.block;
    const win = new BrowserWindow({
      width: 800,
      height: 600,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false, // never steals focus; only typing a reason makes it focusable for a moment
      title: 'Somi Focus',
      webPreferences: securePrefs(this.target),
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    lockDown(win);
    win.on('blur', () => {
      if (!win.isDestroyed()) win.setFocusable(false);
    });
    win.on('close', (e) => {
      if (!this.quitting) {
        e.preventDefault();
        win.hide();
      }
    });
    load(win, this.target, 'block');
    this.block = win;
    return win;
  }

  private ensureCompanion(): BrowserWindow {
    if (this.companion && !this.companion.isDestroyed()) return this.companion;
    const size = COMPANION_SIZE[this.style];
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
      webPreferences: securePrefs(this.target),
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

  /** Push-to-talk (M6): show and focus the input that will record (type-here bubble or chat window); returns that window. */
  focusVoiceInput(): BrowserWindow {
    // The user pressed push-to-talk in another app: bring Somi to the front so its window becomes key
    // and receives the key release. win.focus() alone does not activate an inactive app on macOS
    // (live finding: voice worked once, then releases went to the other app).
    if (process.platform === 'darwin') app.focus({ steal: true });
    if (this.bubblesActive) {
      this.setComposing(true);
      return this.ensureBubble();
    }
    this.showChat('chat');
    return this.ensureChat();
  }

  /** Is this webContents one of Somi's windows, and is that window visible and focused? */
  windowState(webContentsId: number): { visible: boolean; focused: boolean } | null {
    for (const w of [this.chat, this.companion, this.callout, this.bubble, this.setup, this.block]) {
      if (w && !w.isDestroyed() && w.webContents.id === webContentsId) return { visible: w.isVisible(), focused: w.isFocused() };
    }
    return null;
  }

  /** A display was added, removed or changed: keep the companion on screen and the bubbles beside it. */
  onDisplayChange(): void {
    this.ensureCompanionVisible();
    this.updateBubble();
  }

  broadcast(channel: string, payload: unknown): void {
    for (const w of [this.chat, this.companion, this.callout, this.bubble, this.setup, this.block]) {
      if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
    }
  }
}
