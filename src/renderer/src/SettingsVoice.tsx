/**
 * Settings → Voice (M6). The ElevenLabs key goes clipboard → main → Keychain;
 * this window only ever learns whether one is stored.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';
import { TTS_MODEL_LABELS, TTS_MODELS, type TtsModel, type VoiceInfo, type VoiceResult } from '../../shared/voice';
import { DEFAULT_WAKE_SETTINGS, WakeSensitivity, type WakeWordSettings } from '../../shared/wake';
import { prettyAccelerator } from './voice';
import { DEFAULT_LANGUAGE_SETTINGS, languageName, LOCKABLE_LANGUAGES, replyLanguage } from '../../shared/language';

function unwrap<T>(res: { ok: true; value: unknown } | { ok: false; error: string }): VoiceResult<T> {
  return res.ok ? (res.value as VoiceResult<T>) : { ok: false, code: 'bad_request', message: res.error };
}

export function VoiceSection({ state }: { state: AppState }) {
  const voice = state.shell.voice;
  const prefs = state.snapshot?.preferences.voice;
  const [msg, setMsg] = useState<string | null>(null);
  const [voices, setVoices] = useState<VoiceInfo[] | null>(null);
  const [ptt, setPtt] = useState(prefs?.pttShortcut ?? 'Alt+Space');
  const demo = voice.mode === 'demo';

  const save = (patch: Partial<NonNullable<typeof prefs>>) => {
    if (!prefs) return;
    void window.somi.updatePreferences({ voice: { ...prefs, ...patch } });
  };

  async function importKey() {
    setMsg(null);
    const res = await window.somi.importVoiceKey();
    setMsg(res.ok ? 'Key saved (encrypted with your macOS Keychain). The clipboard was cleared. Click Test to check it.' : res.error);
  }
  async function clearKey() {
    setMsg(null);
    const res = await window.somi.clearVoiceKey();
    setVoices(null);
    setMsg(res.ok ? 'Key removed.' : res.error);
  }
  async function test() {
    setMsg('Testing…');
    const res = unwrap<{ voices: number }>(await window.somi.testVoiceKey());
    setMsg(res.ok ? `The key works: ${res.value.voices} voice${res.value.voices === 1 ? '' : 's'} in your account.` : res.message);
  }
  async function loadVoices() {
    setMsg(null);
    const res = unwrap<VoiceInfo[]>(await window.somi.listVoices());
    if (res.ok) setVoices(res.value);
    else setMsg(res.message);
  }
  async function preview() {
    setMsg(null);
    const res = unwrap<null>(await window.somi.previewVoice());
    if (!res.ok) setMsg(res.message);
  }
  async function applyPtt() {
    setMsg(null);
    const res = await window.somi.setPttShortcut(ptt.trim());
    if (!res.ok) setMsg(res.error);
  }

  const options = voices ?? (prefs?.voiceId ? [{ voiceId: prefs.voiceId, name: prefs.voiceName ?? prefs.voiceId, category: null }] : []);

  return (
    <section data-testid="voice-settings">
      <h2>Voice (ElevenLabs)</h2>
      <p className="muted">
        Hold the push-to-talk shortcut, or hold the mic button in chat, and talk. Somi sends that recording to ElevenLabs to transcribe it, then forgets the audio. It never saves
        audio to disk. ElevenLabs may keep requests in your account&apos;s history, under your account&apos;s settings. If you turn on spoken replies, Somi reads its own replies aloud, never agent results or heads-ups. Typing always works without voice.
      </p>
      <div className="row-status" data-testid="voice-status">
        Status: <strong>{voice.mode}</strong>
        {demo && ' · demo uses a fixture transcript and a tone; no microphone, no network'}
        {' · '}Key: <strong>{voice.keyConfigured ? 'saved' : 'not set'}</strong>
        {!voice.secureStorageAvailable && ' · secure storage unavailable, so Somi will not store a key'}
        {' · '}Microphone: <strong>{voice.mic === 'not-determined' ? 'not asked yet' : voice.mic}</strong>
      </div>
      {voice.mic === 'denied' && (
        <div className="alert warn" data-testid="mic-denied">
          Microphone access is off. To use voice, open System Settings → Privacy &amp; Security → Microphone and turn on Somi (while developing, it&apos;s listed as
          &quot;Electron&quot;). Typing works either way.
        </div>
      )}
      <div className="button-row">
        <button className="primary" onClick={() => void importKey()} data-testid="voice-import-key" title="Copy your key from elevenlabs.io first">
          {voice.keyConfigured ? 'Replace key from clipboard' : 'Import key from clipboard'}
        </button>
        {voice.keyConfigured && (
          <>
            <button onClick={() => void test()} data-testid="voice-test-key" disabled={demo} title={demo ? 'Demo mode never contacts ElevenLabs' : undefined}>
              Test
            </button>
            <button onClick={() => void clearKey()} data-testid="voice-clear-key">
              Remove key
            </button>
          </>
        )}
      </div>

      <div className="field">
        <label className="check" htmlFor="speak-replies">
          <input id="speak-replies" type="checkbox" checked={prefs?.speakReplies ?? false} onChange={(e) => save({ speakReplies: e.target.checked })} data-testid="speak-replies" />
          Speak replies
        </label>
        <div className="muted">Esc or Stop interrupts at once.</div>
      </div>

      <div className="field">
        <label htmlFor="voice-pick">Voice</label>
        <div className="row">
          <select
            id="voice-pick"
            value={prefs?.voiceId ?? ''}
            onChange={(e) => {
              const v = options.find((o) => o.voiceId === e.target.value);
              save({ voiceId: v?.voiceId ?? null, voiceName: v?.name ?? null });
            }}
            data-testid="voice-pick"
          >
            <option value="">{options.length ? 'Choose a voice…' : 'Load your voices first'}</option>
            {options.map((v) => (
              <option key={v.voiceId} value={v.voiceId}>
                {v.name}
                {v.category ? ` (${v.category})` : ''}
              </option>
            ))}
          </select>
          <button onClick={() => void loadVoices()} disabled={voice.mode === 'unconfigured'} data-testid="voice-load">
            Load my voices
          </button>
        </div>
        <div className="muted">The voices already in your ElevenLabs account. Somi never clones a voice.</div>
      </div>

      <div className="field">
        <label htmlFor="tts-model">Speech model</label>
        <div className="row">
          <select id="tts-model" value={prefs?.ttsModel ?? 'eleven_v4_turbo'} onChange={(e) => save({ ttsModel: e.target.value as TtsModel })} data-testid="tts-model">
            {TTS_MODELS.map((m) => (
              <option key={m} value={m}>
                {TTS_MODEL_LABELS[m]}
              </option>
            ))}
          </select>
          <button onClick={() => void preview()} disabled={voice.mode === 'unconfigured' || (!demo && !prefs?.voiceId)} data-testid="voice-preview">
            Preview
          </button>
        </div>
        <div className="muted">Using a cloned voice? If it doesn&apos;t sound like you, try Flash v2.5 or Multilingual v2 and compare with Preview.</div>
      </div>

      <div className="field">
        <label htmlFor="ptt-input">Push-to-talk shortcut (hold)</label>
        <div className="row">
          <input id="ptt-input" value={ptt} onChange={(e) => setPtt(e.target.value)} placeholder="Alt+Space" data-testid="ptt-input" />
          <button onClick={() => void applyPtt()} data-testid="ptt-apply">
            Apply
          </button>
        </div>
        <p className={voice.ptt.registered ? 'ok' : 'warn-text'} data-testid="ptt-status">
          {voice.ptt.registered ? `Active: hold ${prettyAccelerator(voice.ptt.accelerator)}` : 'No push-to-talk shortcut is active (the mic button still works).'}
        </p>
        {voice.ptt.error && <div className="alert warn">{voice.ptt.error}</div>}
      </div>

      <WakeWordField state={state} />

      <ReplyLanguageField state={state} />

      <div className="muted" data-testid="voice-usage">
        This month (estimate, counted on this Mac): {voice.usage.ttsChars.toLocaleString('en-US')} characters spoken · {Math.round(voice.usage.sttSeconds)} s transcribed. Your
        ElevenLabs dashboard has the exact figures.
      </div>
      {msg && (
        <div className="alert" data-testid="voice-msg">
          {msg}
        </div>
      )}
    </section>
  );
}

const SENSITIVITY_LABEL: Record<WakeSensitivity, string> = {
  low: 'Low: fewer false starts; say it clearly',
  medium: 'Medium',
  high: 'High: hears you from further away; may start by mistake more often',
};

/** "Hey Somi" (M8, D-068): off by default; the first time it's turned on, Somi explains what that means. */
function WakeWordField({ state }: { state: AppState }) {
  const settings = state.snapshot?.preferences.wakeWord ?? DEFAULT_WAKE_SETTINGS;
  const wake = state.shell.wake;
  const [explaining, setExplaining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (next: WakeWordSettings) => {
    setError(null);
    const res = await window.somi.setWakeWord(next);
    if (!res.ok) setError(res.error);
  };
  const toggle = (on: boolean) => {
    if (on && !settings.explained) return setExplaining(true);
    void save({ ...settings, enabled: on });
  };

  const stateText =
    wake.state === 'listening'
      ? 'Listening for “Hey Somi”. The microphone is open.'
      : wake.state === 'paused'
        ? `${wake.reason ?? 'Paused.'}${wake.micOpen ? ' The microphone stays open.' : ' The microphone is closed.'}`
        : wake.state === 'unavailable'
          ? (wake.reason ?? 'Unavailable.')
          : 'Off. The microphone is closed.';

  return (
    <div className="field" data-testid="wake-settings">
      <label className="check" htmlFor="wake-word">
        <input id="wake-word" type="checkbox" checked={settings.enabled || explaining} onChange={(e) => toggle(e.target.checked)} data-testid="wake-toggle" />
        Listen for &quot;Hey Somi&quot;
      </label>
      {explaining && (
        <div className="alert" role="dialog" aria-label="About Hey Somi" data-testid="wake-explain">
          <p>
            <strong>While this is on, the microphone stays open</strong> whenever Somi is on screen. A small detector on this Mac listens for &quot;Hey Somi&quot;. The detection happens
            here and nothing is sent anywhere. Audio is not saved.
          </p>
          <p>
            When it hears &quot;Hey Somi&quot;, Somi chimes and records what you say next, until you pause. Only that part goes to ElevenLabs to be transcribed, the same as push-to-talk.
          </p>
          <p>
            It pauses while Somi is hidden, while the screen is locked or the Mac is asleep, while you use push-to-talk, and while Somi is speaking. You&apos;ll see a &quot;Hey Somi&quot;
            badge on Somi and a dot in the menu bar whenever the microphone is open.
          </p>
          <div className="button-row">
            <button
              className="primary"
              data-testid="wake-accept"
              onClick={() => {
                setExplaining(false);
                void save({ ...settings, enabled: true, explained: true });
              }}
            >
              Turn on
            </button>
            <button data-testid="wake-cancel" onClick={() => setExplaining(false)}>
              Not now
            </button>
          </div>
        </div>
      )}
      <div className="row">
        <label htmlFor="wake-sensitivity">Sensitivity</label>
        <select
          id="wake-sensitivity"
          value={settings.sensitivity}
          onChange={(e) => void save({ ...settings, sensitivity: WakeSensitivity.parse(e.target.value) })}
          data-testid="wake-sensitivity"
        >
          {WakeSensitivity.options.map((s) => (
            <option key={s} value={s}>
              {SENSITIVITY_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <p className={wake.state === 'unavailable' ? 'warn-text' : 'muted'} data-testid="wake-status">
        {stateText}
        {wake.cpu && ` CPU while listening: detector ${wake.cpu.detector}% · companion window ${wake.cpu.window}% (of one core).`}
      </p>
      {error && <div className="alert warn">{error}</div>}
    </div>
  );
}

export function voiceConnectionReason(state: AppState): string {
  const v = state.shell.voice;
  if (v.mode === 'demo') return 'Demo mode: a fixture transcript and a tone. No microphone, no network.';
  if (v.mode === 'unconfigured') return 'Add an ElevenLabs API key in Settings → Voice. Typing works without it.';
  return 'ElevenLabs Scribe v3 (speech to text) and text to speech, called from the main process with your key. Push-to-talk, or "Hey Somi" if you turn it on (detected on this Mac).';
}

/**
 * Reply language (D-076): Somi follows the language you last spoke or typed,
 * unless "Always reply in" is set. Rows to Sera and Seori stay English.
 */
function ReplyLanguageField({ state }: { state: AppState }) {
  const lang = state.snapshot?.preferences.language ?? DEFAULT_LANGUAGE_SETTINGS;
  const current = replyLanguage(lang);
  const save = (next: typeof lang) => void window.somi.updatePreferences({ language: next });
  const lockable = LOCKABLE_LANGUAGES.includes(lang.lock ?? 'en') ? LOCKABLE_LANGUAGES : [...LOCKABLE_LANGUAGES, lang.lock!];
  return (
    <div className="field" data-testid="reply-language">
      <h3>Reply language</h3>
      <p data-testid="reply-language-current">
        Replying in: <strong>{languageName(current)}</strong> ({lang.lock ? 'always' : 'auto'})
      </p>
      <p className="muted">
        Somi answers, in text and speech, in the language you last spoke or typed clearly, and keeps it until you clearly switch. Short replies like &quot;ok&quot;, names and
        links don&apos;t change it. Requests to Sera and Seori, status lines and routine triggers stay in English.
      </p>
      <div className="row">
        <button onClick={() => save({ ...lang, current: 'en' })} disabled={lang.current === 'en'} data-testid="reply-language-reset">
          Reset to English
        </button>
        <label htmlFor="reply-language-lock">Always reply in</label>
        <select id="reply-language-lock" value={lang.lock ?? ''} onChange={(e) => save({ ...lang, lock: e.target.value === '' ? null : e.target.value })} data-testid="reply-language-lock">
          <option value="">Off (follow me)</option>
          {lockable.map((c) => (
            <option key={c} value={c}>
              {languageName(c)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
