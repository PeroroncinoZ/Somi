/**
 * "Hey Somi" (M8 Part 2, D-068). A fixture detector drives the real
 * WakeController, VoiceService and VoiceController; one test runs the real
 * sherpa-onnx model on speech made with macOS `say` (skipped elsewhere).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { VoiceController } from '../../src/main/voice/controller';
import { ElevenLabsProvider, FixtureSpeechProvider, type FetchLike } from '../../src/main/voice/provider';
import { VoiceService } from '../../src/main/voice/service';
import { WakeController } from '../../src/main/wake/controller';
import type { WakeDetector } from '../../src/main/wake/host';
import { WakeSpotter, type SherpaModule } from '../../src/wake/spotter';
import { SilenceDetector } from '../../src/shared/vad';
import { DEFAULT_VOICE_SETTINGS } from '../../src/shared/voice';
import {
  decideWake,
  DEFAULT_WAKE_SETTINGS,
  keywordsLine,
  noiseFloor,
  WAKE_DEBOUNCE_MS,
  WAKE_SPEECH_TAIL_MS,
  type WakeControlEvent,
  type WakeInputs,
  type WakeWordSettings,
} from '../../src/shared/wake';

const ROOT = resolve(__dirname, '../..');
const COMPANION = 7;

function fakeDetector() {
  const calls: string[] = [];
  const d: WakeDetector = {
    start: (s) => void calls.push(`start:${s}`),
    stop: () => void calls.push('stop'),
    connect: (id) => void calls.push(`connect:${id}`),
    reset: () => void calls.push('reset'),
    pid: 4242,
  };
  return { d, calls };
}

function setup(opts: { live?: boolean; fetch?: FetchLike } = {}) {
  let now = new Date('2026-12-03T20:00:00.000Z').getTime();
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const setTimer = (fn: () => void, ms: number) => {
    const t = { fn, ms, cancelled: false };
    timers.push(t);
    return { cancel: () => void (t.cancelled = true) };
  };
  const fixture = new FixtureSpeechProvider();
  const holder: { control: VoiceController | null } = { control: null };
  const voice = new VoiceService({
    live: () => opts.live ?? true,
    getKey: () => 'sk_test_not_a_real_key_0000000000000000',
    secureStorageAvailable: () => true,
    settings: () => ({ ...DEFAULT_VOICE_SETTINGS, voiceId: 'VOICEidTEST00001' }),
    createProvider: (key) => (opts.fetch ? new ElevenLabsProvider(key, opts.fetch) : fixture),
    fixture,
    mic: { status: () => 'granted', ask: async () => true },
    usage: { load: () => null, save: () => {} },
    playback: { play: () => true, stop: () => {} },
    now: () => new Date(now),
    onChange: () => {},
    setEscapeActive: (a) => holder.control?.setEscapeActive(a),
  });
  const ptt: { id: number; payload: unknown }[] = [];
  const control = new VoiceController({
    voice,
    globalShortcut: { register: () => true, unregister: () => {} },
    focusInput: () => {
      throw new Error('the wake word never focuses a window');
    },
    sendTo: (id, _channel, payload) => ptt.push({ id, payload }),
    accelerator: () => 'Alt+Space',
    publish: () => {},
    now: () => now,
    setTimer,
  });
  holder.control = control;
  const det = fakeDetector();
  const sent: { id: number; e: WakeControlEvent }[] = [];
  const env = { settings: { ...DEFAULT_WAKE_SETTINGS } as WakeWordSettings, hidden: false, window: COMPANION as number | null };
  const wake = new WakeController({
    settings: () => env.settings,
    voiceMode: () => voice.mode(),
    mic: () => 'granted',
    hidden: () => env.hidden,
    listenerWindow: () => env.window,
    voice: () => ({ capturing: voice.currentSession !== null, speaking: voice.currentPhase === 'speaking' }),
    detector: det.d,
    send: (id, e) => void sent.push({ id, e }),
    allowMic: (id) => voice.setWakeListener(id),
    wake: (id) => control.onWake(id),
    onChange: () => {},
    now: () => now,
    setTimer,
  });
  const lastMic = () => [...sent].reverse().find((s) => s.e.action === 'mic')?.e as Extract<WakeControlEvent, { action: 'mic' }> | undefined;
  return {
    voice, control, wake, det, sent, ptt, env, timers, fixture,
    advance: (ms: number) => void (now += ms),
    enable: () => {
      env.settings = { ...env.settings, enabled: true, explained: true };
      return wake.update();
    },
    lastMic,
    micAllowed: () => voice.permitMedia(COMPANION, 'media', ['audio']),
    starts: () => ptt.filter((p) => (p.payload as { action: string }).action === 'start'),
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

const base: WakeInputs = {
  settings: { ...DEFAULT_WAKE_SETTINGS, enabled: true },
  voiceMode: 'live',
  mic: 'granted',
  detectorProblem: null,
  listenerWindow: true,
  hidden: false,
  locked: false,
  asleep: false,
  capturing: false,
  speaking: false,
  speechTail: false,
};

describe('when Somi may listen for "Hey Somi"', () => {
  it('is off by default and never opens the microphone in demo mode, without a key, or without permission', () => {
    expect(DEFAULT_WAKE_SETTINGS.enabled).toBe(false);
    expect(decideWake({ ...base, settings: DEFAULT_WAKE_SETTINGS })).toMatchObject({ state: 'off', micOpen: false });
    expect(decideWake({ ...base, voiceMode: 'demo' })).toMatchObject({ state: 'unavailable', micOpen: false });
    expect(decideWake({ ...base, voiceMode: 'unconfigured' })).toMatchObject({ state: 'unavailable', micOpen: false });
    expect(decideWake({ ...base, mic: 'denied' })).toMatchObject({ state: 'unavailable', micOpen: false });
    expect(decideWake({ ...base, mic: 'not-determined' })).toMatchObject({ state: 'unavailable', micOpen: false });
    expect(decideWake({ ...base, detectorProblem: 'model missing' })).toMatchObject({ state: 'unavailable', micOpen: false, reason: 'model missing' });
    // The test hook's fake microphone is the only way past demo mode.
    expect(decideWake({ ...base, voiceMode: 'demo', fakeMic: true })).toMatchObject({ state: 'listening', micOpen: true, feed: true });
  });

  it('Hidden, a locked screen and sleep close the microphone; recording and speaking keep it but stop the detector', () => {
    for (const k of ['hidden', 'locked', 'asleep'] as const) expect(decideWake({ ...base, [k]: true })).toMatchObject({ state: 'paused', micOpen: false, feed: false });
    for (const k of ['capturing', 'speaking', 'speechTail'] as const) expect(decideWake({ ...base, [k]: true })).toMatchObject({ state: 'paused', micOpen: true, feed: false });
    expect(decideWake(base)).toMatchObject({ state: 'listening', micOpen: true, feed: true });
  });

  it('keyword line carries the pre-tokenized phrase and the sensitivity', () => {
    expect(keywordsLine('medium')).toBe('▁HE Y ▁SO M I :1.5 #0.25 @HEY_SOMI');
    expect(keywordsLine('high')).toMatch(/:2 #0.15 @HEY_SOMI$/);
    expect(keywordsLine('low')).toMatch(/:1 #0.35 @HEY_SOMI$/);
  });

  it('the recording after the wake word uses the floor heard before it, not the first 300 ms (the user may already be talking)', () => {
    expect(noiseFloor([0.01, 0.2, 0.012, 0.3, 0.011, 0.25, 0.01, 0.009, 0.4, 0.01])).toBeCloseTo(0.01);
    expect(noiseFloor([0.1])).toBeNull();
    const vad = new SilenceDetector(0.01); // threshold 0.03, no calibration
    expect(vad.level).toBeCloseTo(0.03);
    expect(vad.push(0, 0.2)).toBe('continue');
    expect(vad.push(150, 0.2)).toBe('continue');
    expect(vad.speechStarted).toBe(true); // speech counted from the first frames
    expect(vad.push(1700, 0.005)).toBe('silence');
  });
});

describe('wake controller (fixture detector)', () => {
  it('turning it on opens the companion stream and starts the detector; a detection chimes and starts the same capture session in the companion', async () => {
    const s = setup({ live: false });
    s.voice.setWakeListener(null);
    // demo mode: unavailable, mic closed
    expect(s.enable()).toMatchObject({ state: 'unavailable', micOpen: false });
    expect(s.det.calls).toEqual([]);
    expect(s.micAllowed()).toBe(false);

    const live = setup();
    expect(live.micAllowed()).toBe(false);
    expect(live.enable()).toMatchObject({ state: 'listening', micOpen: true });
    expect(live.det.calls).toEqual(['start:medium', 'connect:7', 'reset']);
    expect(live.lastMic()).toEqual({ action: 'mic', open: true, feed: true, fake: false });
    expect(live.micAllowed()).toBe(true);
    expect(live.voice.permitMedia(COMPANION, 'media', ['audio', 'video'])).toBe(false); // audio only
    expect(live.voice.permitMedia(99, 'media', ['audio'])).toBe(false); // only the companion

    live.wake.onDetected();
    await live.flush();
    expect(live.sent.some((x) => x.e.action === 'chime')).toBe(true);
    expect(live.voice.currentSession).toMatchObject({ source: 'wake', webContentsId: COMPANION });
    expect(live.starts()).toEqual([{ id: COMPANION, payload: expect.objectContaining({ action: 'start', source: 'wake', fixture: false }) }]);
    // While recording, the detector is not fed (frames are dropped in the companion).
    expect(live.wake.update()).toMatchObject({ state: 'paused', micOpen: true });
    expect(live.lastMic()).toMatchObject({ open: true, feed: false });
  });

  it('nothing is sent to ElevenLabs before the wake word; afterwards only that one recording is', async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(JSON.stringify({ text: 'what is due today' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const s = setup({ fetch });
    s.enable();
    // Minutes of listening, paused stretches, ignored detections: no request.
    s.env.hidden = true;
    s.wake.update();
    s.wake.onDetected();
    s.env.hidden = false;
    s.wake.update();
    s.advance(10 * 60_000);
    s.wake.update();
    expect(fetch).not.toHaveBeenCalled();

    s.wake.onDetected();
    await s.flush();
    const session = s.voice.currentSession!;
    const res = await s.voice.transcribe({ sessionId: session.id, audio: new Uint8Array([1, 2, 3]), mime: 'audio/webm;codecs=opus', durationMs: 1200 });
    expect(res).toEqual({ ok: true, value: { text: 'what is due today' } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]![0])).toMatch(/\/v1\/speech-to-text$/);
  });

  it('paused states don\'t listen: Hidden, lock and sleep close the stream and revoke the permission; detections there are ignored', async () => {
    const s = setup();
    s.enable();
    s.env.hidden = true;
    expect(s.wake.update()).toMatchObject({ state: 'paused', micOpen: false });
    expect(s.lastMic()).toMatchObject({ open: false });
    expect(s.micAllowed()).toBe(false);
    s.wake.onDetected();
    await s.flush();
    expect(s.voice.currentSession).toBeNull();
    s.env.hidden = false;
    expect(s.wake.update().micOpen).toBe(true);

    for (const [down, up] of [
      ['lock-screen', 'unlock-screen'],
      ['suspend', 'resume'],
    ] as const) {
      s.wake.setSystem(down);
      expect(s.wake.update()).toMatchObject({ state: 'paused', micOpen: false });
      expect(s.micAllowed()).toBe(false);
      s.wake.onDetected();
      await s.flush();
      expect(s.voice.currentSession).toBeNull();
      s.wake.setSystem(up);
      expect(s.wake.update()).toMatchObject({ state: 'listening', micOpen: true });
    }
    // Push-to-talk pauses it too.
    await s.voice.beginCapture('hotkey', { webContentsId: 11, senderVisible: true, senderFocused: true });
    expect(s.wake.update()).toMatchObject({ state: 'paused', micOpen: true });
    s.wake.onDetected();
    expect(s.voice.currentSession?.source).toBe('hotkey');
    expect(s.wake.ignored).toBe(4);
  });

  it('turning it off releases the microphone and stops the detector process', () => {
    const s = setup();
    s.enable();
    expect(s.micAllowed()).toBe(true);
    s.env.settings = { ...s.env.settings, enabled: false };
    expect(s.wake.update()).toMatchObject({ state: 'off', micOpen: false });
    expect(s.lastMic()).toEqual({ action: 'mic', open: false, feed: false, fake: false });
    expect(s.micAllowed()).toBe(false);
    expect(s.det.calls.at(-1)).toBe('stop');
    // Idempotent: nothing more happens on the next publish.
    const n = s.sent.length;
    s.wake.update();
    expect(s.sent.length).toBe(n);
  });

  it('Somi\'s own voice can\'t wake it: ignored while speaking and for a tail after, then the detector starts fresh', async () => {
    const s = setup();
    s.enable();
    s.fixture.holdSpeak = true;
    const speaking = s.voice.speak('m1', 'Hey Somi is my name.');
    await s.flush();
    expect(s.voice.currentPhase).toBe('speaking');
    expect(s.wake.update()).toMatchObject({ state: 'paused', micOpen: true });
    expect(s.lastMic()).toMatchObject({ feed: false });
    s.wake.onDetected(); // the detector "heard" Somi saying it
    await s.flush();
    expect(s.voice.currentSession).toBeNull();

    s.fixture.release();
    await speaking;
    s.voice.playbackEnded('m1', false);
    expect(s.wake.update()).toMatchObject({ state: 'paused', reason: 'Paused while Somi speaks.' }); // the tail
    s.wake.onDetected();
    await s.flush();
    expect(s.voice.currentSession).toBeNull();
    const resets = s.det.calls.filter((c) => c === 'reset').length;
    s.advance(WAKE_SPEECH_TAIL_MS);
    s.timers.find((t) => t.ms === WAKE_SPEECH_TAIL_MS && !t.cancelled)!.fn();
    expect(s.wake.update()).toMatchObject({ state: 'listening' });
    expect(s.det.calls.filter((c) => c === 'reset').length).toBe(resets + 1); // nothing heard during speech carries over
    s.wake.onDetected();
    await s.flush();
    expect(s.voice.currentSession?.source).toBe('wake');
    expect(s.wake.ignored).toBe(2);
  });

  it('a second detection within 3 s is ignored (debounce)', async () => {
    const s = setup();
    s.enable();
    s.wake.onDetected();
    await s.flush();
    s.voice.cancelCapture(s.voice.currentSession!.id); // e.g. no speech
    s.wake.update();
    s.advance(WAKE_DEBOUNCE_MS - 1);
    s.wake.onDetected();
    await s.flush();
    expect(s.voice.currentSession).toBeNull();
    s.advance(1);
    s.wake.onDetected();
    await s.flush();
    expect(s.starts()).toHaveLength(2);
  });

  it('a detector that fails is reported, closes the mic, and is retried after turning it off and on', async () => {
    const s = setup();
    s.enable();
    s.wake.onProblem('The wake-word detector could not start: model missing');
    expect(s.wake.update()).toMatchObject({ state: 'unavailable', micOpen: false, reason: expect.stringMatching(/model missing/) });
    expect(s.det.calls.at(-1)).toBe('stop');
    s.env.settings = { ...s.env.settings, enabled: false };
    s.wake.update();
    expect(s.enable()).toMatchObject({ state: 'listening', micOpen: true });
  });
});

describe('the detector process', () => {
  it('imports no network module (audio before the wake word cannot leave this way)', () => {
    for (const f of ['src/wake/worker.ts', 'src/wake/spotter.ts', 'src/wake/protocol.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      expect(src).not.toMatch(/from ['"](node:)?(http|https|net|tls|dgram|dns)['"]|fetch\(|WebSocket|XMLHttpRequest/);
    }
  });

  const canRun = process.platform === 'darwin' && existsSync('/usr/bin/say') && existsSync(join(ROOT, 'node_modules/sherpa-onnx-node'));
  const tmp = canRun ? mkdtempSync(join(tmpdir(), 'somi-wake-')) : '';
  afterAll(() => tmp && rmSync(tmp, { recursive: true, force: true }));

  it.runIf(canRun)('the real model hears "Hey Somi" and not look-alikes (macOS say voices)', () => {
    const sherpa = createRequire(__filename)('sherpa-onnx-node') as SherpaModule & { readWave(f: string): { samples: Float32Array; sampleRate: number } };
    const speak = (name: string, text: string, voice?: string) => {
      const aiff = join(tmp, `${name}.aiff`);
      const wav = join(tmp, `${name}.wav`);
      execFileSync('/usr/bin/say', [...(voice ? ['-v', voice] : []), '-o', aiff, text]);
      execFileSync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav]);
      return sherpa.readWave(wav).samples;
    };
    const hits = (samples: Float32Array) => {
      const spotter = new WakeSpotter(sherpa, join(ROOT, 'resources/wake'), 'medium');
      let n = 0;
      const padded = new Float32Array(samples.length + 16_000);
      padded.set(samples);
      for (let i = 0; i < padded.length; i += 1600) if (spotter.accept(padded.slice(i, i + 1600))) n++;
      return n;
    };
    expect(hits(speak('hey', 'Hey Somi, what is on my calendar today?'))).toBe(1);
    expect(hits(speak('hey2', 'I was saying something else. Hey Somi.', 'Samantha'))).toBe(1);
    expect(hits(speak('neg', 'Hey Siri, play some music. Somebody said hello. Hey sunny morning, so many things.'))).toBe(0);
    // Garbage frames are ignored, not fed.
    const spotter = new WakeSpotter(sherpa, join(ROOT, 'resources/wake'), 'medium');
    expect(spotter.accept(new Float32Array(10_000))).toBe(false);
    expect(spotter.accept('not audio')).toBe(false);
  }, 30_000); // `say`, afconvert and model loading take seconds when the whole suite runs in parallel
});
