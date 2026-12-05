/**
 * Voice broker (M6), main process only.
 *
 * - Capture gate: the microphone opens only for a short, armed session that
 *   main started, from the push-to-talk hotkey (works while Somi is hidden:
 *   the user pressed it) or from the mic button in a visible, focused Somi
 *   window. Electron's permission handler asks `permitMedia`, so a renderer
 *   can't open the mic on its own.
 * - Audio stays in memory: transcribed, then dropped. Nothing is written to
 *   disk or logged.
 * - Speech: only a message's `speech` text (Somi's own words, set by the
 *   runtime), one request at a time; Stop aborts the request and playback.
 * - The key is read from the secret store per call and never leaves main.
 */
import {
  MAX_AUDIO_BYTES,
  MAX_RECORDING_MS,
  normalizeTranscript,
  PREVIEW_TEXT,
  sanitizeForSpeech,
  ttsModelFor,
  usageMonth,
  type AudioMime,
  type VoiceErrorCode,
  type VoiceInfo,
  type VoicePhase,
  type VoiceResult,
  type VoiceSettings,
  type VoiceShellStatus,
} from '../../shared/voice';
import type { MessageView } from '../../shared/schemas';
import { languageName } from '../../shared/language';
import type { SpeechProvider, Transcript } from './provider';

export type MicStatus = VoiceShellStatus['mic'];

export interface MicAccess {
  status(): MicStatus;
  /** Shows the macOS prompt (first use only). */
  ask(): Promise<boolean>;
}

export interface VoiceUsage {
  month: string;
  ttsChars: number;
  sttSeconds: number;
}
export interface UsageStore {
  load(): VoiceUsage | null;
  save(u: VoiceUsage): void;
}

export interface PlaybackSink {
  /** Sends audio to the window that plays it. Resolves false if no window could take it. */
  play(id: string, audio: Uint8Array, fixture: boolean): boolean;
  stop(): void;
}

export interface VoiceDeps {
  live(): boolean;
  getKey(): string | null;
  secureStorageAvailable(): boolean;
  settings(): VoiceSettings;
  /** Live provider for a key (ElevenLabs). Never called in demo mode or without a key. */
  createProvider(key: string): SpeechProvider;
  /** Demo mode: the fixture provider (no network, no microphone). */
  fixture: SpeechProvider;
  mic: MicAccess;
  usage: UsageStore;
  playback: PlaybackSink;
  now(): Date;
  onChange(): void;
  /** Esc works everywhere only while listening or speaking (registered then, released after). */
  setEscapeActive?(active: boolean): void;
  /** The language replies are in now (D-076); default English. */
  replyLanguage?(): string;
}

/** A transcript is matched to the chat message it becomes for this long (D-076). */
const TRANSCRIPT_MATCH_MS = 10 * 60_000;

export type CaptureSource = 'hotkey' | 'button' | 'wake';
export interface CaptureContext {
  /** The window that will record (webContents id). */
  webContentsId: number;
  /** For the mic button: the sender window is visible and focused. Ignored for the hotkey. */
  senderVisible: boolean;
  senderFocused: boolean;
}

interface Session {
  id: string;
  source: CaptureSource;
  webContentsId: number;
  startedAt: number;
  expiresAt: number;
  transcribing: boolean;
}

const MIC_DENIED_MESSAGE =
  'Microphone access is off for Somi. Turn it on in System Settings → Privacy & Security → Microphone (while developing, the entry is "Electron"), then try again. Typing still works.';
const MIC_RESTRICTED_MESSAGE = 'macOS does not allow microphone access on this Mac (a device policy). Typing still works.';

const fail = (code: VoiceErrorCode, message: string): { ok: false; code: VoiceErrorCode; message: string } => ({ ok: false, code, message });

export class VoiceService {
  private phase: VoicePhase = 'idle';
  private message: string | null = null;
  private session: Session | null = null;
  private seq = 0;
  private speechAbort: AbortController | null = null;
  private speakingId: string | null = null;
  private queue: { id: string; text: string }[] = [];
  /** The last transcript and the language Scribe detected, until the chat message with that text is sent (D-076). */
  private lastTranscript: { text: string; language: string | null; probability: number | null; at: number } | null = null;
  /** Reply languages no speech model speaks, already explained once. */
  private unspeakable = new Set<string>();
  private baseline: Set<string> | null = null;
  private readonly spoken = new Set<string>();
  private provider: { key: string; provider: SpeechProvider } | null = null;
  private pttStatus: VoiceShellStatus['ptt'] = { accelerator: '', registered: false, error: null };
  /** The window allowed to hold the "Hey Somi" stream (D-068), or null. Set only by the wake controller. */
  private wakeListener: number | null = null;

  constructor(private readonly deps: VoiceDeps) {}

  // ---------------------------------------------------------------- status

  private key(): string | null {
    try {
      return this.deps.getKey();
    } catch {
      return null;
    }
  }

  mode(): VoiceShellStatus['mode'] {
    if (!this.deps.live()) return 'demo';
    return this.key() ? 'live' : 'unconfigured';
  }

  setPttStatus(s: VoiceShellStatus['ptt']): void {
    this.pttStatus = s;
  }

  status(): VoiceShellStatus {
    return {
      mode: this.mode(),
      keyConfigured: this.key() !== null,
      secureStorageAvailable: this.deps.secureStorageAvailable(),
      phase: this.phase,
      message: this.message,
      mic: this.deps.mic.status(),
      ptt: this.pttStatus,
      usage: this.currentUsage(),
    };
  }

  get currentPhase(): VoicePhase {
    return this.phase;
  }

  get listening(): boolean {
    return this.session !== null && !this.session.transcribing;
  }

  get currentSession(): { id: string; source: CaptureSource; webContentsId: number; transcribing: boolean } | null {
    const s = this.session;
    return s ? { id: s.id, source: s.source, webContentsId: s.webContentsId, transcribing: s.transcribing } : null;
  }

  /** A session past its expiry that never delivered a recording is dropped (it can't block push-to-talk). */
  dropStaleSession(): boolean {
    const s = this.session;
    if (!s || s.transcribing || this.deps.now().getTime() <= s.expiresAt) return false;
    this.session = null;
    this.setPhase('idle', null);
    return true;
  }

  private setPhase(phase: VoicePhase, message: string | null = this.message): void {
    const changed = phase !== this.phase || message !== this.message;
    this.phase = phase;
    this.message = message;
    this.deps.setEscapeActive?.(phase === 'listening' || phase === 'arming' || phase === 'speaking');
    if (changed) this.deps.onChange();
  }

  clearMessage(): void {
    if (this.message !== null) this.setPhase(this.phase, null);
  }

  private providerOrError(): VoiceResult<SpeechProvider> {
    if (!this.deps.live()) return { ok: true, value: this.deps.fixture };
    const key = this.key();
    if (!key) return fail('not_configured', 'Voice needs an ElevenLabs API key: Settings → Voice. Typing works without it.');
    if (this.provider?.key !== key) this.provider = { key, provider: this.deps.createProvider(key) };
    return { ok: true, value: this.provider.provider };
  }

  // ---------------------------------------------------------------- usage

  private currentUsage(): VoiceUsage {
    const month = usageMonth(this.deps.now());
    const saved = this.deps.usage.load();
    return saved && saved.month === month ? saved : { month, ttsChars: 0, sttSeconds: 0 };
  }

  private addUsage(delta: { ttsChars?: number; sttSeconds?: number }): void {
    const u = this.currentUsage();
    this.deps.usage.save({ month: u.month, ttsChars: u.ttsChars + (delta.ttsChars ?? 0), sttSeconds: Math.round((u.sttSeconds + (delta.sttSeconds ?? 0)) * 10) / 10 });
  }

  // ---------------------------------------------------------------- capture

  /**
   * Starts a capture session. The mic button needs a visible, focused window;
   * the hotkey always may (the user deliberately pressed it, even while Somi
   * is hidden), and so may the wake word (the wake controller only reports a
   * detection while it's on and listening). Asks for microphone permission
   * on first use only.
   */
  async beginCapture(source: CaptureSource, ctx: CaptureContext): Promise<VoiceResult<{ sessionId: string; maxMs: number; fixture: boolean }>> {
    if (source === 'button' && !(ctx.senderVisible && ctx.senderFocused)) {
      return fail('not_allowed', 'Somi only listens from a visible window, or while you hold the push-to-talk shortcut.');
    }
    this.dropStaleSession();
    if (this.session) return fail('busy', 'Somi is already listening.');
    const provider = this.providerOrError();
    if (!provider.ok) {
      this.setPhase('idle', provider.message);
      return provider;
    }
    // Speaking and listening never overlap.
    this.stopSpeaking();
    if (this.deps.live()) {
      const mic = this.deps.mic.status();
      if (mic === 'denied') return this.micFail('mic_denied', MIC_DENIED_MESSAGE);
      if (mic === 'restricted') return this.micFail('mic_denied', MIC_RESTRICTED_MESSAGE);
      if (mic !== 'granted') {
        this.setPhase('arming', null);
        const granted = await this.deps.mic.ask();
        if (!granted) return this.micFail('mic_denied', MIC_DENIED_MESSAGE);
      }
    }
    const now = this.deps.now().getTime();
    this.seq += 1;
    this.session = { id: `voice_${now.toString(36)}_${this.seq}`, source, webContentsId: ctx.webContentsId, startedAt: now, expiresAt: now + MAX_RECORDING_MS + 5_000, transcribing: false };
    this.setPhase('listening', null);
    // Demo: the renderer records nothing and sends a placeholder; the fixture provider returns a fixed transcript.
    return { ok: true, value: { sessionId: this.session.id, maxMs: MAX_RECORDING_MS, fixture: !this.deps.live() } };
  }

  private micFail(code: VoiceErrorCode, message: string): { ok: false; code: VoiceErrorCode; message: string } {
    this.setPhase('idle', message);
    return fail(code, message);
  }

  /** The wake controller opens (window id) or closes (null) the wake-word microphone. */
  setWakeListener(webContentsId: number | null): void {
    this.wakeListener = webContentsId;
  }

  /**
   * Electron's permission handler: audio-only media, only for the window
   * holding a live (unexpired, not yet transcribing) session, or the window
   * the wake controller is listening in while "Hey Somi" is on.
   */
  permitMedia(webContentsId: number, permission: string, mediaTypes: readonly string[] | undefined): boolean {
    if (permission !== 'media') return false;
    const audioOnly = (mediaTypes ?? []).length > 0 && (mediaTypes ?? []).every((t) => t === 'audio');
    if (this.wakeListener !== null && webContentsId === this.wakeListener && audioOnly) return true;
    const s = this.session;
    if (!s || s.transcribing || s.webContentsId !== webContentsId) return false;
    if (this.deps.now().getTime() > s.expiresAt) return false;
    const types = mediaTypes ?? [];
    return types.length > 0 && types.every((t) => t === 'audio');
  }

  /** Esc, a cancelled hold, or a window that lost the recording: drop it, send nothing. */
  cancelCapture(sessionId: string | null, message: string | null = null): void {
    if (!this.session || (sessionId !== null && this.session.id !== sessionId)) return;
    this.session = null;
    this.setPhase('idle', message);
  }

  /**
   * Transcribes one recording. The bytes are used once and dropped; nothing
   * is retried automatically and only one transcription runs at a time.
   */
  async transcribe(req: { sessionId: string; audio: Uint8Array; mime: AudioMime; durationMs: number }): Promise<VoiceResult<{ text: string }>> {
    const s = this.session;
    if (!s || s.id !== req.sessionId) return fail('not_allowed', 'That recording is no longer active.');
    if (s.transcribing) return fail('busy', 'Already transcribing that recording.');
    if (req.audio.byteLength === 0) {
      this.cancelCapture(s.id, 'Nothing was recorded.');
      return fail('empty', 'Nothing was recorded.');
    }
    if (req.audio.byteLength > MAX_AUDIO_BYTES) {
      this.cancelCapture(s.id, 'That recording was too large.');
      return fail('bad_request', 'That recording was too large.');
    }
    const provider = this.providerOrError();
    if (!provider.ok) {
      this.cancelCapture(s.id, provider.message);
      return provider;
    }
    s.transcribing = true;
    this.setPhase('transcribing', null);
    const abort = new AbortController();
    let res: VoiceResult<Transcript>;
    try {
      res = await provider.value.transcribe({ audio: req.audio, mime: req.mime }, abort.signal);
    } finally {
      // Drop the only reference main holds to the audio.
      req.audio = new Uint8Array(0);
      if (this.session?.id === s.id) this.session = null;
    }
    if (provider.value.kind === 'elevenlabs') this.addUsage({ sttSeconds: Math.min(req.durationMs, MAX_RECORDING_MS) / 1000 });
    if (!res.ok) {
      this.setPhase('idle', res.message);
      return res;
    }
    const text = normalizeTranscript(res.value.text);
    if (!text) {
      this.setPhase('idle', "Somi didn't catch any words. Try again, or type.");
      return fail('empty', "Somi didn't catch any words.");
    }
    this.setPhase('idle', null);
    this.lastTranscript = { text, language: res.value.language, probability: res.value.probability, at: this.deps.now().getTime() };
    return { ok: true, value: { text } };
  }

  /**
   * The detected language for a chat message, if its text is exactly the
   * transcript just made (sent as is, by the mic, hotkey or "Hey Somi").
   * An edited transcript counts as typed. Used once.
   */
  takeVoiceLanguage(text: string): { language: string | null; probability: number | null } | null {
    const t = this.lastTranscript;
    if (!t || t.text !== text.trim() || this.deps.now().getTime() - t.at > TRANSCRIPT_MATCH_MS) return null;
    this.lastTranscript = null;
    return { language: t.language, probability: t.probability };
  }

  // ---------------------------------------------------------------- speech

  /**
   * Called with every runtime snapshot. Messages present at launch are never
   * spoken. A new Somi message is spoken once, when its `speech` text exists.
   */
  onMessages(messages: readonly MessageView[]): void {
    if (this.baseline === null) {
      this.baseline = new Set(messages.map((m) => m.id));
      return;
    }
    if (!this.deps.settings().speakReplies) return;
    for (const m of messages) {
      if (m.role !== 'somi' || this.baseline.has(m.id) || this.spoken.has(m.id) || !m.speech) continue;
      this.spoken.add(m.id);
      const text = sanitizeForSpeech(m.speech);
      if (!text) continue;
      this.queue.push({ id: m.id, text });
      if (this.queue.length > 3) this.queue.shift(); // never build a backlog of speech
    }
    void this.pump();
  }

  /**
   * A focus-guard line (D-074), spoken because "Speak scoldings aloud" is on
   * (separate from Speak replies). Same queue, so it never talks over a reply.
   */
  speakLine(text: string): void {
    const clean = sanitizeForSpeech(text);
    if (!clean) return;
    this.queue.push({ id: `focus_${this.deps.now().getTime()}`, text: clean });
    if (this.queue.length > 3) this.queue.shift();
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.speakingId || this.session) return;
    const next = this.queue.shift();
    if (!next) return;
    await this.speak(next.id, next.text);
  }

  /** Speaks one text. Returns the outcome (tests and the Settings preview use it). */
  async speak(id: string, text: string, language = this.deps.replyLanguage?.() ?? 'en'): Promise<VoiceResult<null>> {
    const settings = this.deps.settings();
    // A reply language the chosen model doesn't speak uses one that does; none → text only, said once per language (D-076).
    const model = ttsModelFor(language, settings.ttsModel);
    if (!model) {
      if (!this.unspeakable.has(language)) {
        this.unspeakable.add(language);
        const name = languageName(language);
        this.setPhase('idle', `ElevenLabs can't speak ${name} with Somi's speech models, so replies in ${name} are shown as text only.`);
      }
      void this.pump();
      return fail('bad_request', 'No speech model speaks this language.');
    }
    const provider = this.providerOrError();
    if (!provider.ok) {
      this.setPhase('idle', provider.message);
      return provider;
    }
    if (this.deps.live() && !settings.voiceId) {
      this.setPhase('idle', 'Pick a voice in Settings → Voice so Somi can speak.');
      return fail('no_voice', 'No voice picked.');
    }
    this.stopSpeaking();
    const abort = new AbortController();
    this.speechAbort = abort;
    this.speakingId = id;
    this.setPhase('speaking', null);
    const res = await provider.value.speak({ text, voiceId: settings.voiceId ?? 'FIXTUREvoice0001', model }, abort.signal);
    if (this.speechAbort !== abort) return fail('cancelled', 'Stopped.'); // Stop (or a newer reply) took over
    if (provider.value.kind === 'elevenlabs' && res.ok) this.addUsage({ ttsChars: text.length });
    if (!res.ok) {
      this.speechAbort = null;
      this.speakingId = null;
      this.setPhase('idle', res.code === 'cancelled' ? null : res.message);
      void this.pump();
      return res;
    }
    if (!this.deps.playback.play(id, res.value.audio, provider.value.kind === 'fixture')) {
      this.speechAbort = null;
      this.speakingId = null;
      this.setPhase('idle', 'Somi could not play audio right now.');
      return fail('server', 'No window could play the audio.');
    }
    return { ok: true, value: null };
  }

  /** The renderer reports playback finishing (or failing). */
  playbackEnded(id: string, error: boolean): void {
    if (this.speakingId !== id) return;
    this.speechAbort = null;
    this.speakingId = null;
    this.setPhase('idle', error ? 'Somi could not play that reply.' : this.message);
    void this.pump();
  }

  /** Stop / Esc: aborts the request in progress, stops playback, drops the queue. Immediate. */
  stopSpeaking(): boolean {
    const was = this.speakingId !== null || this.queue.length > 0;
    this.queue = [];
    this.speechAbort?.abort();
    this.speechAbort = null;
    if (this.speakingId !== null) {
      this.speakingId = null;
      this.deps.playback.stop();
      if (this.phase === 'speaking') this.setPhase('idle');
    }
    return was;
  }

  /** Esc: cancels listening first, otherwise stops speech. */
  escape(): void {
    if (this.session && !this.session.transcribing) this.cancelCapture(this.session.id, null);
    else this.stopSpeaking();
  }

  // ---------------------------------------------------------------- settings

  async listVoices(): Promise<VoiceResult<VoiceInfo[]>> {
    const provider = this.providerOrError();
    if (!provider.ok) return provider;
    return provider.value.listVoices(new AbortController().signal);
  }

  /** "Test" in Settings: lists voices with the stored key. */
  async testKey(): Promise<VoiceResult<{ voices: number }>> {
    if (!this.deps.live()) return fail('not_configured', 'Demo mode never contacts ElevenLabs. Switch to live mode to test the key.');
    const res = await this.listVoices();
    return res.ok ? { ok: true, value: { voices: res.value.length } } : res;
  }

  /** Settings → Preview: a fixed, code-written sentence with the chosen voice and model. */
  preview(): Promise<VoiceResult<null>> {
    return this.speak(`preview_${this.deps.now().getTime()}`, PREVIEW_TEXT, 'en');
  }

  /** The key changed: drop the cached client. */
  keyChanged(): void {
    this.provider = null;
    this.deps.onChange();
  }
}
