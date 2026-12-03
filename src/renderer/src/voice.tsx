/**
 * Voice in the renderer (M6). Records only for a session main armed (the
 * permission handler refuses the microphone otherwise), keeps audio in
 * memory, sends it once for transcription, then drops it. The transcript goes
 * through the same send() as typed text. The chat window plays replies.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { VoicePlayEvent, VoicePttEvent } from '../../shared/ipc';
import type { AppState } from '../../shared/schemas';
import { MIN_RECORDING_MS, type AudioMime, type VoiceResult, type VoiceShellStatus } from '../../shared/voice';
import { rms, SilenceDetector } from '../../shared/vad';
import { cloneWakeStream, wakeNoiseFloor } from './wake';

interface Recording {
  sessionId: string;
  fixture: boolean;
  startedAt: number;
  recorder: MediaRecorder | null;
  stream: MediaStream | null;
  chunks: Blob[];
  mime: AudioMime;
  /** Level meter for end-of-speech detection (D-067): released with the tracks. */
  meter?: { ctx: AudioContext; timer: ReturnType<typeof setInterval> };
}

const METER_MS = 50;

/** A demo wake recording has no microphone: it "ends" after this long, like a short utterance. */
const FIXTURE_WAKE_MS = 800;

/**
 * Watches the microphone level and calls `onEnd` once: 1.5 s of silence after
 * speech, or 8 s with no speech. Audio stays in this window; only levels are read.
 * `floor`: the room level measured before the wake word (skips calibration).
 */
function startMeter(stream: MediaStream, onEnd: (why: 'silence' | 'no_speech') => void, floor: number | null = null): Recording['meter'] {
  try {
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    const vad = new SilenceDetector(floor);
    const t0 = performance.now();
    let done = false;
    const timer = setInterval(() => {
      if (done) return;
      analyser.getFloatTimeDomainData(buf);
      const verdict = vad.push(performance.now() - t0, rms(buf));
      if (verdict !== 'continue') {
        done = true;
        onEnd(verdict);
      }
    }, METER_MS);
    return { ctx, timer };
  } catch {
    return undefined; // no meter: the release, a second press, Esc and the cap still end it
  }
}

function pickMime(): AudioMime {
  for (const m of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'] as const) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return 'audio/webm';
}

function stopTracks(r: Recording): void {
  if (r.meter) {
    clearInterval(r.meter.timer);
    void r.meter.ctx.close();
    r.meter = undefined;
  }
  r.stream?.getTracks().forEach((t) => t.stop());
}

/** Unwraps the IPC envelope around a VoiceResult. */
function voiceValue<T>(res: { ok: true; value: unknown } | { ok: false; error: string }): VoiceResult<T> {
  if (!res.ok) return { ok: false, code: 'bad_request', message: res.error };
  return res.value as VoiceResult<T>;
}

/**
 * Push-to-talk in one input window (chat or the type-here bubble). Starts on
 * main's hotkey event or the held mic button; on release, transcribes and
 * hands the text to `onTranscript` (the window's normal send).
 */
export function useVoiceInput(onTranscript: (text: string) => void) {
  const rec = useRef<Recording | null>(null);
  /** The session whose microphone is still opening, and what arrived meanwhile (a release or a cancel). */
  const opening = useRef<{ sessionId: string | null; then: 'stop' | 'cancel' | null }>({ sessionId: null, then: null });
  const starting = useRef(false);
  /** The mic button was let go while main was still arming the session. */
  const releasedEarly = useRef(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const onText = useRef(onTranscript);
  useEffect(() => {
    onText.current = onTranscript;
  }, [onTranscript]);

  const finish = useCallback(async (sessionId: string) => {
    const r = rec.current;
    if (!r || r.sessionId !== sessionId) return;
    rec.current = null;
    setRecording(false);
    let bytes: Uint8Array;
    if (r.fixture) {
      bytes = new Uint8Array([0]); // demo: no microphone; the fixture provider returns a fixed transcript
    } else {
      const recorder = r.recorder;
      if (recorder && recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          recorder.addEventListener('stop', () => resolve(), { once: true });
          recorder.stop();
        });
      }
      stopTracks(r);
      bytes = new Uint8Array(await new Blob(r.chunks, { type: r.mime }).arrayBuffer());
      r.chunks.length = 0;
    }
    const durationMs = Date.now() - r.startedAt;
    if (!r.fixture && durationMs < MIN_RECORDING_MS) {
      void window.somi.voiceCancel(sessionId);
      setNote('Hold the key (or the mic button) while you talk.');
      return;
    }
    setBusy(true);
    // The bytes go to main once; nothing here keeps them after this call.
    const res = voiceValue<{ text: string }>(await window.somi.voiceTranscribe(sessionId, bytes, r.mime, Math.min(durationMs, 65_000)));
    setBusy(false);
    if (res.ok) {
      setNote(null);
      onText.current(res.value.text);
    }
  }, []);

  const cancel = useCallback((sessionId: string | null, tellMain: boolean) => {
    const r = rec.current;
    if (r && (sessionId === null || r.sessionId === sessionId)) {
      rec.current = null;
      if (r.recorder && r.recorder.state !== 'inactive') r.recorder.stop();
      stopTracks(r);
      r.chunks.length = 0;
      setRecording(false);
      if (tellMain) void window.somi.voiceCancel(r.sessionId);
    } else if (opening.current.sessionId && (sessionId === null || opening.current.sessionId === sessionId)) {
      // Still opening the microphone: cancel as soon as it is open.
      opening.current.then = 'cancel';
      if (tellMain) void window.somi.voiceCancel(opening.current.sessionId);
    }
  }, []);

  const start = useCallback(
    async (sessionId: string, fixture: boolean, source: 'hotkey' | 'button' | 'wake' = 'button') => {
      const base = { sessionId, fixture, startedAt: Date.now(), chunks: [] as Blob[], mime: pickMime() };
      opening.current = { sessionId, then: null };
      const wake = source === 'wake';
      if (fixture) {
        rec.current = { ...base, recorder: null, stream: null };
        setRecording(true);
        // Demo: no microphone, so nothing would end a wake recording but the cap.
        if (wake) setTimeout(() => void finish(sessionId), FIXTURE_WAKE_MS);
      } else {
        try {
          // After "Hey Somi" the wake-word stream is already open: record from a clone of it, so no words are lost to a mic start.
          const stream = (wake ? cloneWakeStream() : null) ?? (await navigator.mediaDevices.getUserMedia({ audio: true, video: false }));
          const recorder = new MediaRecorder(stream, { mimeType: base.mime });
          const r: Recording = { ...base, recorder, stream, startedAt: Date.now() };
          recorder.addEventListener('dataavailable', (e) => {
            if (e.data.size > 0) r.chunks.push(e.data);
          });
          recorder.start(250);
          r.meter = startMeter(
            stream,
            (why) => {
              if (rec.current?.sessionId !== sessionId) return;
              if (why === 'silence') void finish(sessionId);
              else {
                cancel(sessionId, true);
                setNote("I didn't hear anything, so nothing was sent.");
              }
            },
            wake ? wakeNoiseFloor() : null,
          );
          rec.current = r;
          setRecording(true);
        } catch {
          opening.current = { sessionId: null, then: null };
          void window.somi.voiceCancel(sessionId);
          setNote('Somi could not open the microphone. Typing still works.');
          return;
        }
      }
      const then = opening.current.sessionId === sessionId ? opening.current.then : null;
      opening.current = { sessionId: null, then: null };
      if (then === 'stop') void finish(sessionId);
      else if (then === 'cancel') cancel(sessionId, false);
    },
    [finish, cancel],
  );

  /** A release for this session: finish now, or as soon as the microphone is open. */
  const stop = useCallback(
    (sessionId: string) => {
      if (rec.current?.sessionId === sessionId) void finish(sessionId);
      else if (opening.current.sessionId === sessionId) opening.current.then = 'stop';
    },
    [finish],
  );

  // Main's push-to-talk events for this window.
  useEffect(
    () =>
      window.somi.onVoicePtt((raw) => {
        const e = VoicePttEvent.safeParse(raw);
        if (!e.success) return;
        if (e.data.action === 'start') void start(e.data.sessionId, e.data.fixture, e.data.source ?? 'hotkey');
        else if (e.data.action === 'stop') stop(e.data.sessionId);
        else cancel(e.data.sessionId, false);
      }),
    [start, stop, cancel],
  );

  // Never leave the microphone open when the window goes away.
  useEffect(() => () => cancel(null, true), [cancel]);

  /** Mic button pressed: ask main to arm a session for this (visible, focused) window. */
  const press = useCallback(async () => {
    if (rec.current || starting.current) return;
    starting.current = true;
    releasedEarly.current = false;
    setNote(null);
    try {
      const res = voiceValue<{ sessionId: string; fixture: boolean }>(await window.somi.voiceBegin());
      if (!res.ok) return; // main shows why (shell.voice.message)
      // Released while main was arming: start, then finish at once (the short-press note explains).
      const promise = start(res.value.sessionId, res.value.fixture);
      if (releasedEarly.current) stop(res.value.sessionId);
      await promise;
    } finally {
      starting.current = false;
    }
  }, [start, stop]);

  /** Mic button released. */
  const releaseButton = useCallback(() => {
    const r = rec.current;
    if (r) void finish(r.sessionId);
    else if (opening.current.sessionId) stop(opening.current.sessionId);
    else if (starting.current) releasedEarly.current = true;
  }, [finish, stop]);

  return { recording, busy, note, press, release: releaseButton, cancel: () => cancel(null, true) };
}

const MicIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

/** Hold to talk (pointer, or Space/Enter while focused). Disabled with the reason when voice can't run. */
export function MicButton({ voice, input, className = 'icon-btn' }: { voice: VoiceShellStatus | undefined; input: ReturnType<typeof useVoiceInput>; className?: string }) {
  const unavailable = !voice ? 'Voice is starting…' : voice.mode === 'unconfigured' ? 'Voice needs an ElevenLabs API key (Settings → Voice).' : null;
  const ptt = voice?.ptt.registered ? ` or hold ${prettyAccelerator(voice.ptt.accelerator)}` : '';
  const label = input.recording ? 'Listening: release to send' : `Hold to talk${ptt}`;
  return (
    <button
      type="button"
      className={`${className} mic-btn${input.recording ? ' recording' : ''}`}
      aria-label={unavailable ?? label}
      aria-pressed={input.recording}
      title={unavailable ?? `${label}${voice?.mode === 'demo' ? ' (demo: a fixture transcript, no microphone)' : ''}`}
      disabled={unavailable !== null || input.busy}
      data-testid="mic-button"
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLButtonElement).setPointerCapture?.(e.pointerId);
        void input.press();
      }}
      onPointerUp={() => input.release()}
      onPointerCancel={() => input.cancel()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          void input.press();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          input.release();
        }
      }}
      onClick={(e) => e.preventDefault()}
    >
      <MicIcon />
    </button>
  );
}

export function prettyAccelerator(acc: string): string {
  return acc
    .replace(/CommandOrControl|CmdOrCtrl|Command|Cmd/g, '⌘')
    .replace(/Control|Ctrl/g, '⌃')
    .replace(/Alt|Option/g, '⌥')
    .replace(/Shift/g, '⇧')
    .replace(/\+/g, '');
}

/** The visible listening / transcribing / speaking line, with Stop. Also shows the last voice problem. */
export function VoiceStatus({ app, input, compact = false }: { app: AppState | null; input: ReturnType<typeof useVoiceInput>; compact?: boolean }) {
  const voice = app?.shell.voice;
  if (!voice) return null;
  const listening = input.recording || voice.phase === 'listening' || voice.phase === 'arming';
  const demo = voice.mode === 'demo' ? ' · DEMO (fixture, no microphone)' : '';
  if (listening) {
    return (
      <div className={`voice-line listening${compact ? ' compact' : ''}`} role="status" aria-live="polite" data-testid="voice-listening">
        <span className="rec-dot" aria-hidden="true" />
        <span className="voice-text">
          {voice.phase === 'arming' ? 'Waiting for microphone permission…' : `Listening… stops when you pause, or release or press again · Esc to cancel${demo}`}
        </span>
        {input.recording && (
          <>
            <button type="button" className="link small" onClick={() => input.release()} data-testid="voice-send">
              Send
            </button>
            <button type="button" className="link small" onClick={() => input.cancel()}>
              Cancel
            </button>
          </>
        )}
      </div>
    );
  }
  if (input.busy || voice.phase === 'transcribing') {
    return (
      <div className={`voice-line${compact ? ' compact' : ''}`} role="status" aria-live="polite" data-testid="voice-transcribing">
        <span className="working-dot" aria-hidden="true" />
        <span className="voice-text">Transcribing…</span>
      </div>
    );
  }
  if (voice.phase === 'speaking') {
    return (
      <div className={`voice-line speaking${compact ? ' compact' : ''}`} role="status" aria-live="polite" data-testid="voice-speaking">
        <span className="speak-dot" aria-hidden="true" />
        <span className="voice-text">Speaking{demo}</span>
        <button type="button" className="link small" onClick={() => void window.somi.voiceStop()} data-testid="voice-stop">
          Stop
        </button>
      </div>
    );
  }
  const problem = input.note ?? voice.message;
  if (problem) {
    return (
      <div className={`voice-line problem${compact ? ' compact' : ''}`} role="status" data-testid="voice-problem">
        <span className="voice-text">{problem}</span>
      </div>
    );
  }
  return null;
}

/**
 * Plays reply audio in the chat window (it hides rather than closes, so it's
 * always there). Web Audio, so Stop is immediate. Demo audio is a short tone.
 */
export function useVoicePlayer(): void {
  useEffect(() => {
    let ctx: AudioContext | null = null;
    let source: AudioScheduledSourceNode | null = null;
    let current: string | null = null;
    const stop = () => {
      current = null;
      const s = source;
      source = null;
      try {
        s?.stop();
      } catch {
        /* already stopped */
      }
    };
    const offPlay = window.somi.onVoicePlay((raw) => {
      const e = VoicePlayEvent.safeParse(raw);
      if (!e.success) return;
      stop();
      const id = e.data.id;
      current = id;
      void (async () => {
        try {
          ctx ??= new AudioContext();
          if (ctx.state === 'suspended') await ctx.resume();
          let node: AudioScheduledSourceNode;
          if (e.data.fixture) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 660;
            gain.gain.value = 0.06;
            osc.connect(gain).connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.4);
            node = osc;
          } else {
            const bytes = e.data.audio;
            const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
            if (current !== id) return; // stopped while decoding
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            src.start();
            node = src;
          }
          if (current !== id) {
            node.stop();
            return;
          }
          source = node;
          node.onended = () => {
            if (current !== id) return; // stopped by main; it already knows
            current = null;
            source = null;
            void window.somi.voicePlayback(id, 'ended');
          };
        } catch {
          if (current === id) {
            current = null;
            void window.somi.voicePlayback(id, 'error');
          }
        }
      })();
    });
    const offStop = window.somi.onVoiceStop(stop);
    return () => {
      offPlay();
      offStop();
      stop();
      void ctx?.close();
    };
  }, []);
}
