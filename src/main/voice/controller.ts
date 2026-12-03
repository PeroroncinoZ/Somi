/**
 * Push-to-talk wiring (M6, D-056). Main owns when listening starts and stops:
 * - The hotkey press focuses Somi's input and arms a session. Electron can't
 *   see a global key release, so the release is read from the focused Somi
 *   window's own key events. That often misses when another app keeps focus
 *   (M8, D-067), so a recording also ends on a second press (toggle), on
 *   silence after speech (the window's VAD), on Esc, or at the cap.
 * - Key repeat never toggles: a press only counts when it comes at least
 *   `repeatGapMs` after the start and after the previous press event.
 * - Esc is a global shortcut only while Somi is listening or speaking.
 * - Every session ends by the cap even if no release arrives.
 */
import { IPC_EVENT_VOICE_PTT, type VoicePttEvent } from '../../shared/ipc';
import { MAX_RECORDING_MS } from '../../shared/voice';
import type { GlobalShortcutLike } from '../shortcut';
import { isPttRelease, type KeyInput } from './ptt';
import type { VoiceService } from './service';

export interface InputWindowLike {
  isDestroyed(): boolean;
  webContents: {
    id: number;
    on(event: 'before-input-event', listener: (event: unknown, input: KeyInput) => void): unknown;
    removeListener(event: 'before-input-event', listener: (event: unknown, input: KeyInput) => void): unknown;
  };
}

export interface VoiceControllerDeps {
  voice: VoiceService;
  globalShortcut: GlobalShortcutLike;
  /** Shows and focuses the type-here bubble or the chat window; returns it. */
  focusInput(): InputWindowLike;
  /** Sends to a Somi window by webContents id (no-op if it's gone). */
  sendTo(webContentsId: number, channel: string, payload: unknown): void;
  accelerator(): string;
  publish(): void;
  setTimer?(fn: () => void, ms: number): { cancel(): void };
  now?(): number;
  /**
   * The quiet gap that separates a real second press from key repeat: at
   * least MIN_TOGGLE_GAP_MS, and longer than macOS's initial key-repeat delay.
   */
  repeatGapMs?(): number;
}

/** Presses within this long of the start, or of the previous press event, are key repeat. */
export const MIN_TOGGLE_GAP_MS = 400;

/** After a release, how long the window has to deliver the recording before Somi gives up on it. */
export const DELIVERY_MS = 15_000;

const defaultTimer = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return { cancel: () => clearTimeout(t) };
};

export class VoiceController {
  private escapeRegistered = false;
  /** Release listener, cap timer and delivery watchdog all belong to one session; others never touch them. */
  private watch: { sessionId: string; win: InputWindowLike | null; listener: ((e: unknown, input: KeyInput) => void) | null; timer: { cancel(): void } | null } | null = null;
  /** The hotkey session being recorded, when it started and when the last press event (incl. repeats) arrived. */
  private hotkey: { sessionId: string; startedAt: number; lastPress: number } | null = null;

  constructor(private readonly deps: VoiceControllerDeps) {}

  private send(webContentsId: number, e: VoicePttEvent): void {
    this.deps.sendTo(webContentsId, IPC_EVENT_VOICE_PTT, e);
  }

  /** The push-to-talk hotkey went down. */
  async onPttPress(): Promise<void> {
    const { voice } = this.deps;
    voice.dropStaleSession(); // a recording that never came back must not block push-to-talk forever
    const cur = voice.currentSession;
    if (cur) {
      const t = this.now();
      const h = this.hotkey;
      if (h && h.sessionId === cur.id && !cur.transcribing) {
        const gap = Math.max(MIN_TOGGLE_GAP_MS, this.deps.repeatGapMs?.() ?? 0);
        const isRepeat = t - h.startedAt < gap || t - h.lastPress < gap;
        h.lastPress = t;
        if (!isRepeat) this.release(cur.id); // a second, separate press: stop and send
      }
      return; // key repeat, or already transcribing
    }
    const win = this.deps.focusInput();
    const res = await voice.beginCapture('hotkey', { webContentsId: win.webContents.id, senderVisible: true, senderFocused: true });
    this.deps.publish();
    if (!res.ok) return;
    const sessionId = res.value.sessionId;
    const startedAt = this.now();
    this.hotkey = { sessionId, startedAt, lastPress: startedAt };
    const accelerator = this.deps.accelerator();
    const listener = (_e: unknown, input: KeyInput) => {
      if (isPttRelease(accelerator, input)) this.release(sessionId);
    };
    win.webContents.on('before-input-event', listener);
    this.setWatch({ sessionId, win, listener, timer: this.timer(() => this.release(sessionId), res.value.maxMs) });
    this.send(win.webContents.id, { action: 'start', sessionId, maxMs: MAX_RECORDING_MS, fixture: res.value.fixture });
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private timer(fn: () => void, ms: number): { cancel(): void } {
    return (this.deps.setTimer ?? defaultTimer)(fn, ms);
  }

  /**
   * Key released (or the cap): the window stops recording and sends what it
   * has. If nothing arrives within DELIVERY_MS, the session is dropped so the
   * next press works.
   */
  release(sessionId: string): void {
    if (this.watch?.sessionId !== sessionId) return; // an old session's timer: not ours to touch
    const s = this.deps.voice.currentSession;
    this.clearWatch();
    if (!s || s.id !== sessionId || s.transcribing) return;
    this.send(s.webContentsId, { action: 'stop', sessionId });
    this.setWatch({
      sessionId,
      win: null,
      listener: null,
      timer: this.timer(() => {
        const cur = this.deps.voice.currentSession;
        if (this.watch?.sessionId === sessionId) this.clearWatch();
        if (cur?.id !== sessionId || cur.transcribing) return;
        this.deps.voice.cancelCapture(sessionId, "Somi didn't receive that recording. Hold the key and try again.");
        this.send(cur.webContentsId, { action: 'cancel', sessionId });
        this.deps.publish();
      }, DELIVERY_MS),
    });
  }

  /** Esc anywhere while listening or speaking. */
  escape(): void {
    const s = this.deps.voice.currentSession;
    this.clearWatch();
    this.deps.voice.escape();
    if (s) this.send(s.webContentsId, { action: 'cancel', sessionId: s.id });
    this.deps.publish();
  }

  /**
   * "Hey Somi" was heard (D-068): the same capture session as push-to-talk,
   * recorded by the window that holds the wake-word stream (the companion).
   * There is no key to release: end of speech, Esc, Send or the cap end it.
   */
  async onWake(webContentsId: number): Promise<boolean> {
    const { voice } = this.deps;
    voice.dropStaleSession();
    if (voice.currentSession) return false;
    const res = await voice.beginCapture('wake', { webContentsId, senderVisible: true, senderFocused: true });
    this.deps.publish();
    if (!res.ok) return false;
    const sessionId = res.value.sessionId;
    this.setWatch({ sessionId, win: null, listener: null, timer: this.timer(() => this.release(sessionId), res.value.maxMs) });
    this.send(webContentsId, { action: 'start', sessionId, maxMs: MAX_RECORDING_MS, fixture: res.value.fixture, source: 'wake' });
    return true;
  }

  /** The mic button started a session in a window: the cap applies there too. */
  buttonSessionStarted(sessionId: string, maxMs: number): void {
    this.setWatch({ sessionId, win: null, listener: null, timer: this.timer(() => this.release(sessionId), maxMs) });
  }

  /** Called by VoiceService whenever listening/speaking starts or ends. */
  setEscapeActive(active: boolean): void {
    if (active === this.escapeRegistered) return;
    if (active) {
      try {
        this.escapeRegistered = this.deps.globalShortcut.register('Escape', () => this.escape());
      } catch {
        this.escapeRegistered = false;
      }
    } else {
      this.deps.globalShortcut.unregister('Escape');
      this.escapeRegistered = false;
      this.clearWatchIfIdle();
    }
  }

  private clearWatchIfIdle(): void {
    if (!this.deps.voice.currentSession) this.clearWatch();
  }

  private setWatch(w: NonNullable<VoiceController['watch']>): void {
    this.clearWatch();
    this.watch = w;
  }

  private clearWatch(): void {
    const w = this.watch;
    this.watch = null;
    w?.timer?.cancel();
    if (w?.win && w.listener && !w.win.isDestroyed()) w.win.webContents.removeListener('before-input-event', w.listener);
  }

  dispose(): void {
    this.clearWatch();
    if (this.escapeRegistered) this.deps.globalShortcut.unregister('Escape');
    this.escapeRegistered = false;
  }
}
