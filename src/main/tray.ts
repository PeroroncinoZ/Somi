import { Menu, Tray, nativeImage, type NativeImage } from 'electron';
import type { AppState, DisplayMode } from '../shared/schemas';

/** Draws a ring "S"-less glyph as a template image so macOS can tint it. */
function trayIcon(): NativeImage {
  const make = (size: number) => {
    const buf = Buffer.alloc(size * size * 4);
    const c = (size - 1) / 2;
    const outer = size * 0.44;
    const inner = size * 0.3;
    const dot = size * 0.12;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - c, y - c);
        const on = (d <= outer && d >= inner) || d <= dot;
        const i = (y * size + x) * 4;
        buf[i + 3] = on ? 255 : 0; // BGRA, black with alpha
      }
    }
    return buf;
  };
  const img = nativeImage.createFromBitmap(make(16), { width: 16, height: 16, scaleFactor: 1 });
  img.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: make(32) });
  img.setTemplateImage(true);
  return img;
}

export interface TrayActions {
  openChat(tab?: string): void;
  setDisplayMode(mode: DisplayMode): void;
  setChatStyle(style: 'window' | 'bubbles'): void;
  /** Turns "Hey Somi" off (D-068). */
  stopWakeWord(): void;
  quit(): void;
}

export class TrayController {
  private tray: Tray | null = null;

  constructor(private readonly actions: TrayActions) {}

  create(): void {
    this.tray = new Tray(trayIcon());
    this.tray.setToolTip('Somi');
  }

  update(state: AppState, displayMode: DisplayMode): void {
    if (!this.tray) return;
    const snap = state.snapshot;
    const active = snap?.tasks.filter((t) => !['succeeded', 'failed', 'cancelled'].includes(t.status)).length ?? 0;
    const shortcut = state.shell.shortcut;
    // "Hey Somi" (D-068): whenever the wake-word microphone is open, the menu bar says so.
    const wakeOpen = state.shell.wake.micOpen;
    const wakeItems: Electron.MenuItemConstructorOptions[] = wakeOpen
      ? [
          { label: state.shell.wake.state === 'listening' ? '● Microphone open: listening for “Hey Somi”' : `● Microphone open (${state.shell.wake.reason ?? 'paused'})`, enabled: false },
          { label: 'Turn off “Hey Somi”', click: () => this.actions.stopWakeWord() },
          { type: 'separator' },
        ]
      : [];
    const menu = Menu.buildFromTemplate([
      ...wakeItems,
      { label: snap?.mode === 'demo' ? 'Demo mode — no external actions' : 'Somi', enabled: false },
      {
        label: state.shell.runtimeAvailable
          ? `Somi is ${snap?.characterState ?? 'starting'} · ${active} active task${active === 1 ? '' : 's'}`
          : `Task runtime unavailable${state.shell.runtimeError ? `: ${state.shell.runtimeError}` : ''}`,
        enabled: false,
      },
      { type: 'separator' },
      { label: 'Open Chat', accelerator: shortcut.registered ? shortcut.accelerator : undefined, click: () => this.actions.openChat('chat') },
      { label: 'Tasks', click: () => this.actions.openChat('tasks') },
      { label: 'Agents', click: () => this.actions.openChat('agents') },
      {
        label: 'Chat as',
        submenu: (['bubbles', 'window'] as const).map((c) => ({
          label: c === 'bubbles' ? 'Speech bubbles by Somi' : 'Chat window',
          type: 'radio' as const,
          checked: (snap?.preferences.chatStyle ?? 'window') === c,
          click: () => this.actions.setChatStyle(c),
        })),
      },
      {
        label: 'Character',
        submenu: (['companion', 'compact', 'hidden'] as DisplayMode[]).map((m) => ({
          label: m[0]!.toUpperCase() + m.slice(1),
          type: 'radio' as const,
          checked: displayMode === m,
          click: () => this.actions.setDisplayMode(m),
        })),
      },
      ...(shortcut.registered
        ? []
        : [{ label: `Shortcut unavailable — fix in Settings…`, click: () => this.actions.openChat('settings') }]),
      { label: 'Settings…', click: () => this.actions.openChat('settings') },
      { type: 'separator' },
      { label: 'Quit Somi (stops local monitoring)', accelerator: 'CommandOrControl+Q', click: () => this.actions.quit() },
    ]);
    this.tray.setContextMenu(menu);
    this.tray.setToolTip(`Somi — ${snap?.characterState ?? 'starting'}${wakeOpen ? ' · microphone open for “Hey Somi”' : ''}`);
    this.tray.setTitle(wakeOpen ? '●' : '');
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
