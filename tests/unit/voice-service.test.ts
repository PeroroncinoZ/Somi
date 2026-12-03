import { afterEach, describe, expect, it, vi } from 'vitest';
import { FixtureSpeechProvider } from '../../src/main/voice/provider';
import { VoiceService, type MicStatus, type VoiceUsage } from '../../src/main/voice/service';
import type { MessageView } from '../../src/shared/schemas';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '../../src/shared/voice';

const KEY = 'sk_TESTKEYdonotuse0123456789abcdefABCDEF';

/** A live "ElevenLabs" provider that is really the fixture (no network). */
function liveFake(): FixtureSpeechProvider {
  const p = new FixtureSpeechProvider();
  Object.defineProperty(p, 'kind', { value: 'elevenlabs' });
  return p;
}

function setup(opts: { live?: boolean; key?: string | null; mic?: MicStatus; askResult?: boolean; settings?: Partial<VoiceSettings> } = {}) {
  let now = new Date('2026-12-02T20:00:00.000Z');
  let key = opts.key === undefined ? KEY : opts.key;
  let mic: MicStatus = opts.mic ?? 'granted';
  const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, speakReplies: true, voiceId: 'VOICEid0001', voiceName: 'Test', ...opts.settings };
  const live = liveFake();
  const fixture = new FixtureSpeechProvider();
  let usage: VoiceUsage | null = null;
  const played: { id: string; fixture: boolean }[] = [];
  const ask = vi.fn(async () => {
    mic = opts.askResult === false ? 'denied' : 'granted';
    return opts.askResult !== false;
  });
  const playback = { play: vi.fn((id: string, _a: Uint8Array, f: boolean) => (played.push({ id, fixture: f }), true)), stop: vi.fn() };
  const escape: boolean[] = [];
  const createProvider = vi.fn(() => live);
  const svc = new VoiceService({
    live: () => opts.live ?? true,
    getKey: () => key,
    secureStorageAvailable: () => true,
    settings: () => settings,
    createProvider,
    fixture,
    mic: { status: () => mic, ask },
    usage: { load: () => usage, save: (u) => void (usage = u) },
    playback,
    now: () => now,
    onChange: () => {},
    setEscapeActive: (a) => escape.push(a),
  });
  return {
    svc, live, fixture, played, playback, ask, escape, createProvider, settings,
    setKey: (k: string | null) => void (key = k),
    advance: (ms: number) => void (now = new Date(now.getTime() + ms)),
    usage: () => usage,
  };
}

const ctx = (over: Partial<{ webContentsId: number; senderVisible: boolean; senderFocused: boolean }> = {}) => ({ webContentsId: 3, senderVisible: true, senderFocused: true, ...over });
const msg = (id: string, speech: string | null, role: MessageView['role'] = 'somi'): MessageView => ({ id, role, content: `content of ${id}`, createdAt: '2026-12-02T20:00:00.000Z', taskId: null, speech });

afterEach(() => vi.restoreAllMocks());

describe('capture gate: the microphone opens only for a session main armed', () => {
  it('no capture starts while hidden without the hotkey; the hotkey works while hidden', async () => {
    const s = setup();
    // Mic button in a window that is hidden, or not focused: refused before any permission prompt.
    expect(await s.svc.beginCapture('button', ctx({ senderVisible: false }))).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(await s.svc.beginCapture('button', ctx({ senderFocused: false }))).toMatchObject({ ok: false, code: 'not_allowed' });
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false);
    // The push-to-talk hotkey is a deliberate act: it may start even with Somi hidden.
    const res = await s.svc.beginCapture('hotkey', ctx({ senderVisible: false, senderFocused: false }));
    expect(res.ok).toBe(true);
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(true);
  });

  it('allows audio only, only for the armed window, only until the session ends or expires', async () => {
    const s = setup();
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false); // nothing armed
    const res = await s.svc.beginCapture('button', ctx());
    if (!res.ok) throw new Error(res.message);
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(true);
    expect(s.svc.permitMedia(4, 'media', ['audio'])).toBe(false); // another window
    expect(s.svc.permitMedia(3, 'media', ['audio', 'video'])).toBe(false); // camera never
    expect(s.svc.permitMedia(3, 'media', [])).toBe(false);
    expect(s.svc.permitMedia(3, 'notifications', undefined)).toBe(false);
    s.advance(70_000);
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false); // past the 60 s cap (+ grace)
    s.svc.cancelCapture(res.value.sessionId);
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false);
  });

  it('one session at a time', async () => {
    const s = setup();
    expect((await s.svc.beginCapture('button', ctx())).ok).toBe(true);
    expect(await s.svc.beginCapture('hotkey', ctx())).toMatchObject({ ok: false, code: 'busy' });
  });

  it('Esc registers only while listening or speaking', async () => {
    const s = setup();
    const res = await s.svc.beginCapture('hotkey', ctx());
    if (!res.ok) throw new Error();
    expect(s.escape.at(-1)).toBe(true);
    s.svc.escape();
    expect(s.escape.at(-1)).toBe(false);
    expect(s.svc.currentSession).toBeNull();
  });
});

describe('microphone permission', () => {
  it('asks on first use only, then never again once granted', async () => {
    const s = setup({ mic: 'not-determined' });
    const res = await s.svc.beginCapture('button', ctx());
    expect(res.ok).toBe(true);
    expect(s.ask).toHaveBeenCalledTimes(1);
    if (res.ok) s.svc.cancelCapture(res.value.sessionId);
    await s.svc.beginCapture('button', ctx());
    expect(s.ask).toHaveBeenCalledTimes(1);
  });

  it('denied: explains how to re-enable it, never opens the mic, and leaves chat alone', async () => {
    const s = setup({ mic: 'denied' });
    const res = await s.svc.beginCapture('hotkey', ctx());
    expect(res).toMatchObject({ ok: false, code: 'mic_denied' });
    expect(s.svc.status().message).toMatch(/System Settings → Privacy & Security → Microphone/);
    expect(s.svc.status().message).toMatch(/Typing still works/);
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false);
    expect(s.svc.status().phase).toBe('idle');
  });

  it('denied at the first prompt behaves the same', async () => {
    const s = setup({ mic: 'not-determined', askResult: false });
    expect(await s.svc.beginCapture('button', ctx())).toMatchObject({ ok: false, code: 'mic_denied' });
    expect(s.svc.permitMedia(3, 'media', ['audio'])).toBe(false);
  });

  it('demo mode never touches the microphone (fixture session)', async () => {
    const s = setup({ live: false, mic: 'denied' });
    const res = await s.svc.beginCapture('button', ctx());
    expect(res).toMatchObject({ ok: true, value: { fixture: true } });
    expect(s.ask).not.toHaveBeenCalled();
  });
});

describe('missing or invalid key: chat stays usable', () => {
  it('no key: voice explains, no mic prompt, no provider', async () => {
    const s = setup({ key: null, mic: 'not-determined' });
    expect(s.svc.status().mode).toBe('unconfigured');
    expect(await s.svc.beginCapture('button', ctx())).toMatchObject({ ok: false, code: 'not_configured' });
    expect(s.svc.status().message).toMatch(/Settings → Voice/);
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.createProvider).not.toHaveBeenCalled();
  });

  it('a rejected key becomes one plain message and is not retried', async () => {
    const s = setup();
    const res = await s.svc.beginCapture('button', ctx());
    if (!res.ok) throw new Error();
    s.live.failNext.transcribe = { code: 'auth', message: 'ElevenLabs rejected the API key. Replace it in Settings → Voice.' };
    const spy = vi.spyOn(s.live, 'transcribe');
    const out = await s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1, 2]), mime: 'audio/webm', durationMs: 1200 });
    expect(out).toMatchObject({ ok: false, code: 'auth' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(s.svc.status().message).toMatch(/rejected the API key/);
    expect(s.svc.currentSession).toBeNull();
  });
});

describe('transcription', () => {
  it('normalizes the transcript, drops the session, and counts seconds (live only)', async () => {
    const s = setup();
    s.live.transcripts.push('  when is my  cse 311 midterm?\n');
    const res = await s.svc.beginCapture('hotkey', ctx());
    if (!res.ok) throw new Error();
    const out = await s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm;codecs=opus', durationMs: 2500 });
    expect(out).toEqual({ ok: true, value: { text: 'when is my cse 311 midterm?' } });
    expect(s.svc.currentSession).toBeNull();
    expect(s.usage()).toMatchObject({ month: '2026-12', sttSeconds: 2.5 });
  });

  it('rejects a stale session and never runs two transcriptions for one recording', async () => {
    const s = setup();
    const res = await s.svc.beginCapture('hotkey', ctx());
    if (!res.ok) throw new Error();
    expect(await s.svc.transcribe({ sessionId: 'voice_other_9', audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 900 })).toMatchObject({ ok: false, code: 'not_allowed' });
    const spy = vi.spyOn(s.live, 'transcribe');
    const first = s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 900 });
    const second = await s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 900 });
    expect(second).toMatchObject({ ok: false, code: 'busy' });
    await first;
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('empty words are not sent to chat', async () => {
    const s = setup();
    s.live.transcripts.push('   ');
    const res = await s.svc.beginCapture('hotkey', ctx());
    if (!res.ok) throw new Error();
    expect(await s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 900 })).toMatchObject({ ok: false, code: 'empty' });
  });
});

describe('spoken replies', () => {
  it('speaks only new Somi messages that carry speech text; never the launch backlog, user text or agent results', async () => {
    const s = setup();
    s.svc.onMessages([msg('msg_old0000001', 'An old reply')]);
    s.svc.onMessages([
      msg('msg_old0000001', 'An old reply'),
      msg('msg_user000001', null, 'user'),
      msg('msg_agent00001', null), // an agent result: no speech text
      msg('msg_new0000001', 'Sera is on it. https://example.com/x'),
    ]);
    await vi.waitFor(() => expect(s.live.spoken).toHaveLength(1));
    expect(s.live.spoken[0]).toMatchObject({ text: 'Sera is on it. the link', voiceId: 'VOICEid0001', model: 'eleven_v4_turbo' });
    expect(s.played).toEqual([{ id: 'msg_new0000001', fixture: false }]);
    expect(s.usage()?.ttsChars).toBe('Sera is on it. the link'.length);
    // The same message is never spoken twice.
    s.svc.playbackEnded('msg_new0000001', false);
    s.svc.onMessages([msg('msg_new0000001', 'Sera is on it. https://example.com/x')]);
    expect(s.live.spoken).toHaveLength(1);
  });

  it('speaks nothing when "Speak replies" is off (the default)', async () => {
    const s = setup({ settings: { speakReplies: false } });
    s.svc.onMessages([]);
    s.svc.onMessages([msg('msg_new0000001', 'Hello')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.live.spoken).toHaveLength(0);
  });

  it('Stop interrupts a request in flight: nothing plays, playback is told to stop', async () => {
    const s = setup();
    s.live.holdSpeak = true;
    const pending = s.svc.speak('msg_x00000001', 'A long answer');
    await vi.waitFor(() => expect(s.svc.status().phase).toBe('speaking'));
    expect(s.svc.stopSpeaking()).toBe(true);
    expect(s.svc.status().phase).toBe('idle');
    expect(s.playback.stop).toHaveBeenCalledTimes(1);
    expect(await pending).toMatchObject({ ok: false, code: 'cancelled' });
    expect(s.played).toHaveLength(0);
    expect(s.usage()).toBeNull(); // a stopped request isn't counted
  });

  it('Stop during playback stops the audio at once and drops queued replies', async () => {
    const s = setup();
    s.svc.onMessages([]);
    s.svc.onMessages([msg('msg_a00000001', 'First'), msg('msg_b00000001', 'Second')]);
    await vi.waitFor(() => expect(s.played).toHaveLength(1));
    s.svc.stopSpeaking();
    expect(s.playback.stop).toHaveBeenCalled();
    s.svc.playbackEnded('msg_a00000001', false); // a late "ended" after Stop is ignored
    await new Promise((r) => setTimeout(r, 0));
    expect(s.played).toHaveLength(1);
    expect(s.svc.status().phase).toBe('idle');
  });

  it('Esc stops speech when not listening', async () => {
    const s = setup();
    await s.svc.speak('msg_x00000001', 'Hi');
    expect(s.svc.status().phase).toBe('speaking');
    s.svc.escape();
    expect(s.svc.status().phase).toBe('idle');
    expect(s.playback.stop).toHaveBeenCalled();
  });

  it('listening cuts off speech; no voice picked explains instead of guessing', async () => {
    const s = setup();
    await s.svc.speak('msg_x00000001', 'Hi');
    await s.svc.beginCapture('hotkey', ctx());
    expect(s.playback.stop).toHaveBeenCalled();
    const t = setup({ settings: { voiceId: null } });
    expect(await t.svc.speak('msg_y00000001', 'Hi')).toMatchObject({ ok: false, code: 'no_voice' });
    expect(t.svc.status().message).toMatch(/Pick a voice/);
  });

  it('demo mode uses the fixture provider: no network, no usage', async () => {
    const s = setup({ live: false });
    await s.svc.speak('msg_x00000001', 'Hi');
    expect(s.fixture.spoken).toHaveLength(1);
    expect(s.live.spoken).toHaveLength(0);
    expect(s.played[0]?.fixture).toBe(true);
    expect(s.usage()).toBeNull();
  });
});

describe('usage estimate and secrecy', () => {
  it('resets at the start of a new month', async () => {
    const s = setup();
    await s.svc.speak('msg_x00000001', 'Twelve chars');
    expect(s.svc.status().usage).toMatchObject({ month: '2026-12', ttsChars: 12 });
    s.advance(31 * 24 * 3600_000);
    expect(s.svc.status().usage).toEqual({ month: '2027-01', ttsChars: 0, sttSeconds: 0 });
  });

  it('the key never appears in status (what the renderer sees) or in logs', async () => {
    const logs: unknown[] = [];
    for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(...a));
    const s = setup();
    s.live.failNext.speak = { code: 'auth', message: 'ElevenLabs rejected the API key. Replace it in Settings → Voice.' };
    await s.svc.speak('msg_x00000001', 'Hi');
    const res = await s.svc.beginCapture('hotkey', ctx());
    if (res.ok) await s.svc.transcribe({ sessionId: res.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 900 });
    await s.svc.listVoices();
    const seen = JSON.stringify([s.svc.status(), logs]);
    expect(seen).not.toContain(KEY);
    expect(seen).not.toContain('TESTKEY');
  });
});
