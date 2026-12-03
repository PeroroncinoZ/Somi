import { describe, expect, it, vi } from 'vitest';
import { DELIVERY_MS, VoiceController, type InputWindowLike } from '../../src/main/voice/controller';
import { FixtureSpeechProvider } from '../../src/main/voice/provider';
import { isPttRelease, type KeyInput } from '../../src/main/voice/ptt';
import { VoiceService } from '../../src/main/voice/service';
import { DEFAULT_VOICE_SETTINGS } from '../../src/shared/voice';

function setup(repeatGap = 525) {
  const sent: { id: number; channel: string; payload: unknown }[] = [];
  const registered = new Map<string, () => void>();
  const gs = {
    register: vi.fn((acc: string, cb: () => void) => (registered.set(acc, cb), true)),
    unregister: vi.fn((acc: string) => void registered.delete(acc)),
  };
  let listener: ((e: unknown, input: KeyInput) => void) | null = null;
  const win: InputWindowLike = {
    isDestroyed: () => false,
    webContents: {
      id: 11,
      on: (_e, l) => (listener = l),
      removeListener: () => (listener = null),
    },
  };
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const holder: { control: VoiceController | null } = { control: null };
  let now = new Date('2026-12-02T20:00:00.000Z').getTime();
  const voice = new VoiceService({
    live: () => false, // demo: fixture session, no microphone
    getKey: () => null,
    secureStorageAvailable: () => true,
    settings: () => DEFAULT_VOICE_SETTINGS,
    createProvider: () => new FixtureSpeechProvider(),
    fixture: new FixtureSpeechProvider(),
    mic: { status: () => 'granted', ask: async () => true },
    usage: { load: () => null, save: () => {} },
    playback: { play: () => true, stop: () => {} },
    now: () => new Date(now),
    onChange: () => {},
    setEscapeActive: (a) => holder.control?.setEscapeActive(a),
  });
  const focusInput = vi.fn(() => win);
  const control = new VoiceController({
    voice,
    globalShortcut: gs,
    focusInput,
    sendTo: (id, channel, payload) => sent.push({ id, channel, payload }),
    accelerator: () => 'Alt+Space',
    publish: () => {},
    now: () => now,
    repeatGapMs: () => repeatGap, // default: macOS InitialKeyRepeat (375 ms) + 150
    setTimer: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return { cancel: () => void (t.cancelled = true) };
    },
  });
  holder.control = control;
  return {
    control, voice, sent, registered, gs, focusInput, timers,
    key: (input: KeyInput) => listener?.({}, input),
    hasListener: () => listener !== null,
    advance: (ms: number) => void (now += ms),
    starts: () => sent.filter((e) => (e.payload as { action: string }).action === 'start').length,
  };
}

describe('push-to-talk controller', () => {
  it('hotkey press focuses the input, starts a session there, and the key release sends it', async () => {
    const s = setup();
    await s.control.onPttPress();
    expect(s.focusInput).toHaveBeenCalledTimes(1);
    expect(s.sent[0]).toMatchObject({ id: 11, channel: 'voice:ptt', payload: { action: 'start', fixture: true, maxMs: 60_000 } });
    expect(s.registered.has('Escape')).toBe(true);
    s.key({ type: 'keyDown', key: 'a', code: 'KeyA' }); // other keys don't stop it
    expect(s.sent).toHaveLength(1);
    s.key({ type: 'keyUp', key: ' ', code: 'Space' });
    expect(s.sent[1]).toMatchObject({ id: 11, payload: { action: 'stop' } });
    expect(s.hasListener()).toBe(false);
  });

  it('presses while already listening (key repeat) are ignored', async () => {
    const s = setup();
    await s.control.onPttPress();
    await s.control.onPttPress();
    await s.control.onPttPress();
    expect(s.focusInput).toHaveBeenCalledTimes(1);
    expect(s.sent.filter((e) => (e.payload as { action: string }).action === 'start')).toHaveLength(1);
  });

  it('release missed: a second, separate press stops and sends (toggle, D-067)', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.advance(2_000); // talking; the keyUp went to another app
    await s.control.onPttPress();
    expect(s.sent.at(-1)).toMatchObject({ id: 11, payload: { action: 'stop' } });
    expect(s.hasListener()).toBe(false);
    expect(s.starts()).toBe(1);
  });

  it('key repeat while holding never toggles off: the first repeat and a stream every 90 ms', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.advance(375); // macOS default initial repeat delay
    await s.control.onPttPress();
    for (let i = 0; i < 40; i++) {
      s.advance(90);
      await s.control.onPttPress();
    }
    expect(s.sent.map((e) => (e.payload as { action: string }).action)).toEqual(['start']);
    // Let go (keyUp missed), pause, press again: that one toggles.
    s.advance(800);
    await s.control.onPttPress();
    expect(s.sent.at(-1)).toMatchObject({ payload: { action: 'stop' } });
  });

  it('a quick double tap within 400 ms of the start does not toggle off', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.advance(300);
    await s.control.onPttPress();
    expect(s.sent.map((e) => (e.payload as { action: string }).action)).toEqual(['start']);
  });

  it('a slow key-repeat setting widens the gap: a first repeat at 1.8 s still does not toggle', async () => {
    const s = setup(1_950); // InitialKeyRepeat 120 units (1.8 s) + 150
    await s.control.onPttPress();
    s.advance(1_800);
    await s.control.onPttPress();
    expect(s.sent.map((e) => (e.payload as { action: string }).action)).toEqual(['start']);
  });

  it('the 60 s cap stops a recording whose release was never seen', async () => {
    const s = setup();
    await s.control.onPttPress();
    expect(s.timers[0]?.ms).toBe(60_000);
    s.timers[0]!.fn();
    expect(s.sent.at(-1)).toMatchObject({ payload: { action: 'stop' } });
  });

  it('Esc cancels: the window drops the audio, the session ends, and Esc is released again', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.registered.get('Escape')!();
    expect(s.sent.at(-1)).toMatchObject({ id: 11, payload: { action: 'cancel' } });
    expect(s.voice.currentSession).toBeNull();
    expect(s.registered.has('Escape')).toBe(false);
    expect(s.timers[0]!.cancelled).toBe(true);
  });
});

describe('a recording can never get stuck (live finding: "can no longer hear me after first time")', () => {
  it("an old mic-button session's 60 s timer doesn't cancel a later hotkey recording", async () => {
    const s = setup();
    const b = await s.voice.beginCapture('button', { webContentsId: 11, senderVisible: true, senderFocused: true });
    if (!b.ok) throw new Error();
    s.control.buttonSessionStarted(b.value.sessionId, 60_000);
    await s.voice.transcribe({ sessionId: b.value.sessionId, audio: new Uint8Array([0]), mime: 'audio/webm', durationMs: 900 });
    await s.control.onPttPress();
    s.timers[0]!.fn(); // the old button cap fires anyway (already queued when it was cancelled)
    s.key({ type: 'keyUp', key: ' ', code: 'Space' });
    expect(s.sent.filter((e) => (e.payload as { action: string }).action === 'stop')).toHaveLength(1);
  });

  it('a release whose recording never arrives is dropped after the delivery window, and the next press works', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.key({ type: 'keyUp', key: ' ', code: 'Space' });
    const watchdog = s.timers.find((t) => t.ms === DELIVERY_MS && !t.cancelled)!;
    expect(watchdog).toBeDefined();
    await s.control.onPttPress(); // still waiting for the recording: ignored
    expect(s.starts()).toBe(1);
    watchdog.fn();
    expect(s.sent.at(-1)).toMatchObject({ id: 11, payload: { action: 'cancel' } });
    expect(s.voice.currentSession).toBeNull();
    expect(s.voice.status().message).toMatch(/didn't receive that recording/);
    await s.control.onPttPress();
    expect(s.starts()).toBe(2);
  });

  it('a session past its expiry never blocks the next press', async () => {
    const s = setup();
    await s.control.onPttPress();
    s.timers.forEach((t) => (t.cancelled = true)); // e.g. the window was gone and nothing fired
    s.advance(70_000);
    await s.control.onPttPress();
    expect(s.starts()).toBe(2);
  });

  it('a transcription in progress is not dropped by the delivery watchdog', async () => {
    const s = setup();
    await s.control.onPttPress();
    const id = s.voice.currentSession!.id;
    s.key({ type: 'keyUp', key: ' ', code: 'Space' });
    const pending = s.voice.transcribe({ sessionId: id, audio: new Uint8Array([0]), mime: 'audio/webm', durationMs: 900 });
    s.timers.find((t) => t.ms === DELIVERY_MS)!.fn();
    expect(await pending).toMatchObject({ ok: true });
  });
});

describe('isPttRelease', () => {
  it.each([
    ['Alt+Space', { type: 'keyUp', key: ' ', code: 'Space' }, true],
    ['Alt+Space', { type: 'keyUp', key: 'Alt', code: 'AltLeft' }, true],
    ['Alt+Space', { type: 'keyDown', key: ' ', code: 'Space' }, false],
    ['Alt+Space', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft' }, false],
    ['CommandOrControl+Shift+M', { type: 'keyUp', key: 'Meta', code: 'MetaLeft' }, true],
    ['CommandOrControl+Shift+M', { type: 'keyUp', key: 'm', code: 'KeyM' }, true],
    ['Control+.', { type: 'keyUp', key: '.', code: 'Period' }, true],
    ['F5', { type: 'keyUp', key: 'F5', code: 'F5' }, true],
  ] as const)('%s with %o → %s', (acc, input, want) => {
    expect(isPttRelease(acc, input)).toBe(want);
  });
});
