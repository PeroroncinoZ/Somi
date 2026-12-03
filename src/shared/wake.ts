/**
 * "Hey Somi" wake word (M8 Part 2, D-068). Detection is local: sherpa-onnx
 * keyword spotting (Apache-2.0 code and model) in its own utility process.
 * The companion window streams 16 kHz microphone frames straight to that
 * process over a MessagePort; main never sees them, nothing is written to
 * disk, and nothing leaves the Mac until the wake word is heard. Then only
 * the following utterance goes to speech to text, exactly like push-to-talk.
 *
 * This file is Node-free: the renderer imports the schemas and the decision.
 */
import { z } from 'zod';

export const WakeSensitivity = z.enum(['low', 'medium', 'high']);
export type WakeSensitivity = z.infer<typeof WakeSensitivity>;

export const WakeWordSettings = z.object({
  /** Listen for "Hey Somi". Off by default; turning it on keeps the microphone open. */
  enabled: z.boolean(),
  sensitivity: WakeSensitivity,
  /** The one-time explanation was shown and accepted. */
  explained: z.boolean(),
});
export type WakeWordSettings = z.infer<typeof WakeWordSettings>;
export const DEFAULT_WAKE_SETTINGS: WakeWordSettings = { enabled: false, sensitivity: 'medium', explained: false };

/**
 * The keyword in the model's own BPE tokens. Computed once with the model's
 * bpe.model (sentencepiece: "HEY SOMI" → ▁HE Y ▁SO M I), so Somi needs no
 * Python tokenizer at runtime. Changing the phrase means re-tokenizing it.
 */
export const WAKE_KEYWORD_TOKENS = '▁HE Y ▁SO M I';
export const WAKE_KEYWORD_ID = 'HEY_SOMI';

/** Spotter tuning per sensitivity: a higher boost and a lower threshold trigger more easily. */
export const SENSITIVITY_PARAMS: Record<WakeSensitivity, { score: number; threshold: number }> = {
  low: { score: 1.0, threshold: 0.35 },
  medium: { score: 1.5, threshold: 0.25 },
  high: { score: 2.0, threshold: 0.15 },
};

/** The keywords buffer handed to the spotter (one line: tokens :boost #threshold @id). */
export function keywordsLine(s: WakeSensitivity): string {
  const p = SENSITIVITY_PARAMS[s];
  return `${WAKE_KEYWORD_TOKENS} :${p.score} #${p.threshold} @${WAKE_KEYWORD_ID}`;
}

export const WAKE_SAMPLE_RATE = 16_000;
/** Frames the companion sends: 100 ms of 16 kHz mono float samples. */
export const WAKE_FRAME_SAMPLES = 1_600;
/** The detector accepts at most this many samples per message (anything larger is dropped). */
export const WAKE_MAX_FRAME_SAMPLES = 4_800;
/** A second detection within this long of the last one is ignored. */
export const WAKE_DEBOUNCE_MS = 3_000;
/** After Somi stops speaking, the detector stays deaf this long (room echo of its own voice). */
export const WAKE_SPEECH_TAIL_MS = 1_000;

export type WakeState = 'off' | 'unavailable' | 'paused' | 'listening';

/** What Settings, the tray and the companion show. Never audio, never levels. */
export const WakeShellStatus = z.object({
  state: z.enum(['off', 'unavailable', 'paused', 'listening']),
  /** Why it's unavailable or paused, in plain words; null while listening or off. */
  reason: z.string().nullable(),
  /** The microphone is open for the wake word right now (the indicator shows). */
  micOpen: z.boolean(),
  /** CPU while listening, percent of one core (app metrics, sampled every few seconds); null when not measured. */
  cpu: z.object({ detector: z.number().nonnegative(), window: z.number().nonnegative() }).nullable(),
});
export type WakeShellStatus = z.infer<typeof WakeShellStatus>;
export const DEFAULT_WAKE_STATUS: WakeShellStatus = { state: 'off', reason: null, micOpen: false, cpu: null };

export interface WakeInputs {
  settings: WakeWordSettings;
  /** Voice mode: demo never uses the microphone; unconfigured has no speech-to-text key. */
  voiceMode: 'demo' | 'live' | 'unconfigured';
  mic: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';
  /** The detector can't run here (not macOS arm64/x64, or the model failed to load). */
  detectorProblem: string | null;
  /** The companion window exists (it hosts the microphone stream). */
  listenerWindow: boolean;
  hidden: boolean;
  locked: boolean;
  asleep: boolean;
  /** Push-to-talk or a wake recording is open, or a recording is being transcribed. */
  capturing: boolean;
  speaking: boolean;
  /** Still within WAKE_SPEECH_TAIL_MS of Somi's speech ending. */
  speechTail: boolean;
  /** Tests only (unpackaged): Chromium's fake microphone may stand in for the real one in demo mode. */
  fakeMic?: boolean;
}

export interface WakeDecision {
  state: WakeState;
  reason: string | null;
  /** The companion should hold the microphone stream open. */
  micOpen: boolean;
  /** Frames should reach the detector. */
  feed: boolean;
}

/**
 * When Somi may listen for the wake word. Off and unavailable close the
 * microphone; Hidden, a locked screen and sleep close it too; capturing and
 * speaking keep the stream but stop feeding the detector.
 */
export function decideWake(i: WakeInputs): WakeDecision {
  const closed = (state: WakeState, reason: string | null): WakeDecision => ({ state, reason, micOpen: false, feed: false });
  if (!i.settings.enabled) return closed('off', null);
  if (i.voiceMode === 'demo' && !i.fakeMic) return closed('unavailable', "Demo mode never uses the microphone. Switch to live mode to use 'Hey Somi'.");
  if (i.voiceMode === 'unconfigured') return closed('unavailable', "'Hey Somi' needs speech to text: add an ElevenLabs API key above.");
  if (!i.fakeMic && (i.mic === 'denied' || i.mic === 'restricted')) {
    return closed('unavailable', 'Microphone access is off for Somi (System Settings → Privacy & Security → Microphone).');
  }
  if (!i.fakeMic && i.mic === 'not-determined') return closed('unavailable', 'Somi needs microphone permission. Turn the setting off and on again to be asked.');
  if (i.detectorProblem) return closed('unavailable', i.detectorProblem);
  if (i.hidden) return closed('paused', 'Paused while Somi is hidden.');
  if (i.locked) return closed('paused', 'Paused while the screen is locked.');
  if (i.asleep) return closed('paused', 'Paused while the Mac sleeps.');
  if (!i.listenerWindow) return closed('paused', 'Paused until the companion window is back.');
  if (i.capturing) return { state: 'paused', reason: 'Paused while Somi records you.', micOpen: true, feed: false };
  if (i.speaking || i.speechTail) return { state: 'paused', reason: 'Paused while Somi speaks.', micOpen: true, feed: false };
  return { state: 'listening', reason: null, micOpen: true, feed: true };
}

/** main → companion window: hold the wake-word microphone open or not, feed the detector or not, play the chime. */
export const IPC_EVENT_WAKE = 'wake:control';
/** main → companion window: a fresh MessagePort to the detector (transferred, no payload). */
export const IPC_EVENT_WAKE_PORT = 'wake:port';
export const WakeControlEvent = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mic'), open: z.boolean(), feed: z.boolean(), fake: z.boolean() }),
  z.object({ action: z.literal('chime') }),
]);
export type WakeControlEvent = z.infer<typeof WakeControlEvent>;

/** Noise floor for the wake recording's end-of-speech detection: a low percentile of recent frame levels. */
export function noiseFloor(levels: readonly number[], percentile = 0.2): number | null {
  if (levels.length < 5) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * percentile))]!;
}
