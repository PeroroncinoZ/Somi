/**
 * Speech providers (M6), main process only. ElevenLabs for speech to text
 * (Scribe) and text to speech; a fixture provider for demo mode and tests
 * (no network, no microphone). The API key is passed per call and never
 * logged or returned. Endpoints verified 2026-12-02 (docs/INTEGRATIONS.md).
 */
import { z } from 'zod';
import { STT_MODEL, TTS_OUTPUT_FORMAT, type AudioMime, type TtsModel, type VoiceErrorCode, type VoiceInfo, type VoiceResult } from '../../shared/voice';

export interface TranscribeInput {
  audio: Uint8Array;
  mime: AudioMime;
}
/** A transcript plus the language Scribe detected (D-076; never forced: no language_code is sent). */
export interface Transcript {
  text: string;
  language: string | null;
  probability: number | null;
}
export interface SpeakInput {
  text: string;
  voiceId: string;
  model: TtsModel;
}

export interface SpeechProvider {
  readonly kind: 'elevenlabs' | 'fixture';
  transcribe(input: TranscribeInput, signal: AbortSignal): Promise<VoiceResult<Transcript>>;
  speak(input: SpeakInput, signal: AbortSignal): Promise<VoiceResult<{ audio: Uint8Array; mime: 'audio/mpeg' }>>;
  listVoices(signal: AbortSignal): Promise<VoiceResult<VoiceInfo[]>>;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string | FormData; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export const ELEVENLABS_BASE = 'https://api.elevenlabs.io';
const TIMEOUT_MS = 45_000;

const fail = (code: VoiceErrorCode, message: string): { ok: false; code: VoiceErrorCode; message: string } => ({ ok: false, code, message });

const ErrorBody = z.object({ detail: z.union([z.object({ status: z.string().optional(), message: z.string().optional() }), z.array(z.unknown()), z.string()]).optional() });

/**
 * Maps an ElevenLabs HTTP error to a plain message. Uses the status code and
 * the documented `detail.status` code word only; never echoes response text.
 */
export function classifyHttpError(status: number, body: unknown): { ok: false; code: VoiceErrorCode; message: string } {
  const res = classifyHttpErrorPlain(status, body);
  // Add ElevenLabs' own code word (never its free text) so a refusal can be diagnosed.
  const word = detailStatus(body);
  const tag = word && /^[a-z_]{2,48}$/.test(word) ? ` (ElevenLabs: ${word}, HTTP ${status})` : ` (HTTP ${status})`;
  return { ...res, message: `${res.message}${tag}` };
}

function detailStatus(body: unknown): string | undefined {
  const parsed = ErrorBody.safeParse(body);
  return parsed.success && parsed.data.detail && typeof parsed.data.detail === 'object' && !Array.isArray(parsed.data.detail) ? parsed.data.detail.status : undefined;
}

function classifyHttpErrorPlain(status: number, body: unknown): { ok: false; code: VoiceErrorCode; message: string } {
  const detail = detailStatus(body);
  if (detail === 'quota_exceeded' || status === 402) return fail('quota', 'Your ElevenLabs credits are used up for now. Check your plan at elevenlabs.io.');
  if (detail === 'invalid_api_key' || status === 401) return fail('auth', 'ElevenLabs rejected the API key. Replace it in Settings → Voice.');
  if (status === 403) return fail('auth', "ElevenLabs refused this request. The key may not allow this feature, or it's limited to other IP addresses.");
  if (detail === 'too_many_concurrent_requests' || detail === 'system_busy' || status === 429) {
    return fail('rate_limited', detail === 'system_busy' ? 'ElevenLabs is busy right now. Try again in a moment.' : 'ElevenLabs is limiting requests right now. Try again in a moment.');
  }
  if (detail === 'voice_not_found' || status === 404) return fail('no_voice', 'That voice is no longer in your ElevenLabs account. Pick another in Settings → Voice.');
  if (status === 400 || status === 422) return fail('bad_request', 'ElevenLabs could not use that request.');
  return fail('server', 'ElevenLabs returned an error.');
}

function classifyThrown(err: unknown, signal: AbortSignal): { ok: false; code: VoiceErrorCode; message: string } {
  if (signal.aborted) return fail('cancelled', 'Stopped.');
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return fail('network', 'ElevenLabs took too long to answer.');
  return fail('network', 'Could not reach ElevenLabs. Check your internet connection.');
}

/** Verified 2026-12-05 (docs/INTEGRATIONS.md): language_code (docs show both "eng" and "en") and language_probability (0–1). */
const SttResponse = z.object({ text: z.string(), language_code: z.string().max(35).nullable().optional(), language_probability: z.number().min(0).max(1).nullable().optional() });
const VoicesResponse = z.object({
  voices: z.array(z.object({ voice_id: z.string(), name: z.string(), category: z.string().nullable().optional() })),
  has_more: z.boolean().optional(),
  next_page_token: z.string().nullable().optional(),
});

export class ElevenLabsProvider implements SpeechProvider {
  readonly kind = 'elevenlabs' as const;
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  private async request(path: string, init: { method: string; headers?: Record<string, string>; body?: string | FormData }, signal: AbortSignal) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const combined = AbortSignal.any([signal, timeout]);
    return this.fetchImpl(`${ELEVENLABS_BASE}${path}`, { method: init.method, headers: { 'xi-api-key': this.apiKey, ...init.headers }, body: init.body, signal: combined });
  }

  async transcribe(input: TranscribeInput, signal: AbortSignal): Promise<VoiceResult<Transcript>> {
    const form = new FormData();
    form.append('model_id', STT_MODEL);
    form.append('tag_audio_events', 'false');
    const ext = input.mime.startsWith('audio/mp4') ? 'm4a' : input.mime.startsWith('audio/ogg') ? 'ogg' : 'webm';
    // Copy into a fresh ArrayBuffer-backed view (Blob wants ArrayBuffer, not SharedArrayBuffer).
    form.append('file', new Blob([new Uint8Array(input.audio)], { type: input.mime.split(';')[0] }), `speech.${ext}`);
    try {
      // No enable_logging=false: zero-retention mode is enterprise-only and other accounts are refused (live finding, D-058).
      const res = await this.request('/v1/speech-to-text', { method: 'POST', body: form }, signal);
      if (!res.ok) return classifyHttpError(res.status, await res.json().catch(() => null));
      const body = SttResponse.safeParse(await res.json());
      if (!body.success) return fail('server', 'ElevenLabs returned a transcript Somi could not read.');
      return { ok: true, value: { text: body.data.text, language: body.data.language_code ?? null, probability: body.data.language_probability ?? null } };
    } catch (err) {
      return classifyThrown(err, signal);
    }
  }

  async speak(input: SpeakInput, signal: AbortSignal): Promise<VoiceResult<{ audio: Uint8Array; mime: 'audio/mpeg' }>> {
    try {
      const res = await this.request(
        `/v1/text-to-speech/${encodeURIComponent(input.voiceId)}?output_format=${TTS_OUTPUT_FORMAT}`,
        { method: 'POST', headers: { 'content-type': 'application/json', accept: 'audio/mpeg' }, body: JSON.stringify({ text: input.text, model_id: input.model }) },
        signal,
      );
      if (!res.ok) return classifyHttpError(res.status, await res.json().catch(() => null));
      const audio = new Uint8Array(await res.arrayBuffer());
      if (audio.byteLength === 0) return fail('server', 'ElevenLabs returned no audio.');
      return { ok: true, value: { audio, mime: 'audio/mpeg' } };
    } catch (err) {
      return classifyThrown(err, signal);
    }
  }

  async listVoices(signal: AbortSignal): Promise<VoiceResult<VoiceInfo[]>> {
    const voices: VoiceInfo[] = [];
    let token: string | null = null;
    try {
      for (let page = 0; page < 10; page++) {
        const q = new URLSearchParams({ page_size: '100', include_total_count: 'false' });
        if (token) q.set('next_page_token', token);
        const res = await this.request(`/v2/voices?${q.toString()}`, { method: 'GET' }, signal);
        if (!res.ok) return classifyHttpError(res.status, await res.json().catch(() => null));
        const body = VoicesResponse.safeParse(await res.json());
        if (!body.success) return fail('server', 'ElevenLabs returned a voice list Somi could not read.');
        for (const v of body.data.voices) voices.push({ voiceId: v.voice_id, name: v.name.slice(0, 100), category: v.category ?? null });
        if (!body.data.has_more || !body.data.next_page_token) break;
        token = body.data.next_page_token;
      }
      return { ok: true, value: voices };
    } catch (err) {
      return classifyThrown(err, signal);
    }
  }
}

/** Demo mode and tests: deterministic, no network, no microphone. Labeled as a fixture everywhere it shows. */
export const FIXTURE_TRANSCRIPT = 'When is my DEMO 101 midterm? Put it on my calendar';
export const FIXTURE_VOICES: VoiceInfo[] = [{ voiceId: 'FIXTUREvoice0001', name: 'Demo voice (fixture)', category: 'premade' }];

export class FixtureSpeechProvider implements SpeechProvider {
  readonly kind = 'fixture' as const;
  readonly spoken: SpeakInput[] = [];
  transcripts: string[] = [];
  /** Tests: the language each fixture transcript reports (default English, 0.99). */
  languages: { language: string | null; probability: number | null }[] = [];
  /** Tests: make the next call of a kind fail. */
  failNext: Partial<Record<'transcribe' | 'speak' | 'listVoices', { code: VoiceErrorCode; message: string }>> = {};
  /** Tests: hold speak() until released, to exercise Stop mid-request. */
  holdSpeak = false;
  private releaseHeld: (() => void) | null = null;

  release(): void {
    this.releaseHeld?.();
  }

  private takeFailure(kind: 'transcribe' | 'speak' | 'listVoices') {
    const f = this.failNext[kind];
    if (!f) return null;
    delete this.failNext[kind];
    return fail(f.code, f.message);
  }

  transcribe(input: TranscribeInput, signal: AbortSignal): Promise<VoiceResult<Transcript>> {
    if (signal.aborted) return Promise.resolve(fail('cancelled', 'Stopped.'));
    const f = this.takeFailure('transcribe');
    if (f) return Promise.resolve(f);
    if (input.audio.byteLength === 0) return Promise.resolve(fail('empty', 'No audio was recorded.'));
    const lang = this.languages.shift() ?? { language: 'en', probability: 0.99 };
    return Promise.resolve({ ok: true, value: { text: this.transcripts.shift() ?? FIXTURE_TRANSCRIPT, ...lang } });
  }

  async speak(input: SpeakInput, signal: AbortSignal): Promise<VoiceResult<{ audio: Uint8Array; mime: 'audio/mpeg' }>> {
    const f = this.takeFailure('speak');
    if (f) return f;
    this.spoken.push(input);
    if (this.holdSpeak) {
      await new Promise<void>((resolve) => {
        this.releaseHeld = resolve;
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
    }
    if (signal.aborted) return fail('cancelled', 'Stopped.');
    // A few bytes standing in for audio; the renderer's fixture path plays a short tone instead.
    return { ok: true, value: { audio: new Uint8Array([0x46, 0x49, 0x58]), mime: 'audio/mpeg' } };
  }

  listVoices(): Promise<VoiceResult<VoiceInfo[]>> {
    const f = this.takeFailure('listVoices');
    if (f) return Promise.resolve(f);
    return Promise.resolve({ ok: true, value: FIXTURE_VOICES });
  }
}
