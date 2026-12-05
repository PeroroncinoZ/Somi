/**
 * Voice (M6). Push-to-talk speech to text and spoken replies through
 * ElevenLabs, brokered by main (D-055, D-056). The runtime stays network-free
 * and never sees audio. This file is crypto- and Node-free so the renderer can
 * import the schemas.
 */
import { z } from 'zod';
import { Accelerator } from './accelerator';

/** Verified against ElevenLabs' docs on 2026-12-02 (docs/INTEGRATIONS.md). */
export const STT_MODEL = 'scribe_v3';
export const TTS_MODELS = ['eleven_v4_turbo', 'eleven_flash_v2_5', 'eleven_multilingual_v2'] as const;
export const TtsModel = z.enum(TTS_MODELS);
export type TtsModel = z.infer<typeof TtsModel>;
/**
 * ElevenLabs: a clone on Eleven v4 "may sound substantially different", and
 * professional clones train automatically on Flash v2.5 and Multilingual v2
 * (D-059). The labels say so, because a cloned voice is the common case.
 */
export const TTS_MODEL_LABELS: Record<TtsModel, string> = {
  eleven_v4_turbo: 'Eleven v4 Turbo: lowest latency; a cloned voice may sound different',
  eleven_flash_v2_5: 'Eleven Flash v2.5: low latency, cheaper; clones are trained on it',
  eleven_multilingual_v2: 'Eleven Multilingual v2: slower; clones are trained on it',
};
/**
 * Languages each speech model speaks (ElevenLabs models page, read
 * 2026-12-05; D-076). Multilingual v2: 29. Flash v2.5: those plus hu, no, vi.
 * Eleven v4 is documented as "90+ languages" without a list, so Somi counts
 * only the languages listed for Eleven v3 plus Flash v2.5's, a subset it can
 * stand behind.
 */
const MULTILINGUAL_V2_LANGS = ['en', 'ja', 'zh', 'de', 'hi', 'fr', 'ko', 'pt', 'it', 'es', 'id', 'nl', 'tr', 'fil', 'pl', 'sv', 'bg', 'ro', 'ar', 'cs', 'el', 'fi', 'hr', 'ms', 'sk', 'da', 'ta', 'uk', 'ru'];
const FLASH_V2_5_LANGS = [...MULTILINGUAL_V2_LANGS, 'hu', 'no', 'vi'];
const V3_LISTED_LANGS = [
  'af', 'ar', 'hy', 'as', 'ast', 'az', 'be', 'bn', 'bs', 'bg', 'my', 'yue', 'ca', 'ceb', 'ny', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fil', 'fi', 'fr', 'gl', 'ka', 'de', 'el', 'gu', 'ha', 'he', 'hi',
  'hu', 'is', 'id', 'ga', 'it', 'ja', 'jv', 'kn', 'kk', 'ky', 'ko', 'lv', 'ln', 'lt', 'lb', 'mk', 'ms', 'ml', 'mt', 'zh', 'mi', 'mr', 'mn', 'ne', 'no', 'oc', 'or', 'ps', 'fa', 'pl', 'pt', 'pa',
  'ro', 'ru', 'sr', 'sd', 'sk', 'sl', 'so', 'es', 'sw', 'sv', 'tg', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'cy', 'yo',
];
export const TTS_LANGUAGES: Record<TtsModel, ReadonlySet<string>> = {
  eleven_multilingual_v2: new Set(MULTILINGUAL_V2_LANGS),
  eleven_flash_v2_5: new Set(FLASH_V2_5_LANGS),
  eleven_v4_turbo: new Set([...V3_LISTED_LANGS, ...FLASH_V2_5_LANGS]),
};

/**
 * The speech model for a reply language: the user's own model when it speaks
 * it, else Flash v2.5, Multilingual v2 (clones are trained on both, D-059),
 * then v4 Turbo. Null: no model speaks it, so Somi shows the text only.
 */
export function ttsModelFor(language: string, preferred: TtsModel): TtsModel | null {
  if (TTS_LANGUAGES[preferred].has(language)) return preferred;
  const order: TtsModel[] = ['eleven_flash_v2_5', 'eleven_multilingual_v2', 'eleven_v4_turbo'];
  return order.find((m) => TTS_LANGUAGES[m].has(language)) ?? null;
}

/** Code-written text for the Settings preview (never chat content). */
export const PREVIEW_TEXT = "Hi, I'm Somi. This is how I'll sound when I answer you.";
export const TTS_OUTPUT_FORMAT = 'mp3_44100_128';

/** Recording limits. 60 s of Opus at the browser's default bitrate is well under 1 MB; 5 MB leaves room. */
export const MAX_RECORDING_MS = 60_000;
export const MIN_RECORDING_MS = 300;
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
/** Longest text Somi sends to text to speech in one request (also caps cost). */
export const MAX_SPEECH_CHARS = 1000;

export const DEFAULT_PTT_SHORTCUT = 'Alt+Space';

export const VoiceSettings = z.object({
  /** Speak Somi's own replies aloud. Off by default. */
  speakReplies: z.boolean(),
  /** An ElevenLabs voice from the user's account (picked from the list; never cloned by Somi). */
  voiceId: z.string().regex(/^[A-Za-z0-9]{8,64}$/).nullable(),
  voiceName: z.string().max(100).nullable(),
  ttsModel: TtsModel,
  /** Hold to talk. */
  pttShortcut: Accelerator,
});
export type VoiceSettings = z.infer<typeof VoiceSettings>;
export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  speakReplies: false,
  voiceId: null,
  voiceName: null,
  ttsModel: 'eleven_v4_turbo',
  pttShortcut: DEFAULT_PTT_SHORTCUT,
};

export const AudioMime = z.enum(['audio/webm', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']);
export type AudioMime = z.infer<typeof AudioMime>;

export const VoiceErrorCode = z.enum([
  'not_configured',
  'auth',
  'quota',
  'rate_limited',
  'network',
  'bad_request',
  'server',
  'busy',
  'no_voice',
  'mic_denied',
  'mic_unavailable',
  'not_allowed',
  'empty',
  'cancelled',
]);
export type VoiceErrorCode = z.infer<typeof VoiceErrorCode>;

export type VoiceResult<T> = { ok: true; value: T } | { ok: false; code: VoiceErrorCode; message: string };

export const VoiceInfo = z.object({ voiceId: z.string(), name: z.string(), category: z.string().nullable() });
export type VoiceInfo = z.infer<typeof VoiceInfo>;

export const VoicePhase = z.enum(['idle', 'arming', 'listening', 'transcribing', 'speaking']);
export type VoicePhase = z.infer<typeof VoicePhase>;

/** What the renderer may know about voice: never the key. */
export const VoiceShellStatus = z.object({
  mode: z.enum(['demo', 'live', 'unconfigured']),
  keyConfigured: z.boolean(),
  secureStorageAvailable: z.boolean(),
  phase: VoicePhase,
  /** The last problem to show near the mic (plain words), or null. */
  message: z.string().nullable(),
  mic: z.enum(['granted', 'denied', 'restricted', 'not-determined', 'unknown']),
  ptt: z.object({ accelerator: z.string(), registered: z.boolean(), error: z.string().nullable() }),
  /** Local estimate for this calendar month (UTC). */
  usage: z.object({ month: z.string(), ttsChars: z.number().int().nonnegative(), sttSeconds: z.number().nonnegative() }),
});
export type VoiceShellStatus = z.infer<typeof VoiceShellStatus>;

/** URLs and long codes are never read aloud; text is capped. */
export function sanitizeForSpeech(text: string): string {
  const cleaned = text
    .replace(/https?:\/\/\S+/gi, 'the link')
    .replace(/\b[A-Za-z0-9_-]{25,}\b/g, '')
    .replace(/[*_`#>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_SPEECH_CHARS) return cleaned;
  const cut = cleaned.slice(0, MAX_SPEECH_CHARS);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return (end > MAX_SPEECH_CHARS / 2 ? cut.slice(0, end + 1) : cut).trim();
}

/** Typed and spoken requests go through the same normalization before chat:send. */
export function normalizeTranscript(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 4000);
}

/** The companion shows real voice activity: listening while recording, speaking while audio plays. */
export function voiceCharacterState<S extends string>(base: S, phase: VoicePhase | undefined): S | 'listening' | 'speaking' {
  if (phase === 'listening' || phase === 'arming') return 'listening';
  if (phase === 'speaking') return 'speaking';
  return base;
}

/** The month key used for the usage estimate. */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}
