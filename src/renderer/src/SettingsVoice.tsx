/**
 * Settings → Voice (M6). The ElevenLabs key goes clipboard → main → Keychain;
 * this window only ever learns whether one is stored.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';
import { TTS_MODEL_LABELS, TTS_MODELS, type TtsModel, type VoiceInfo, type VoiceResult } from '../../shared/voice';
import { prettyAccelerator } from './voice';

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

export function voiceConnectionReason(state: AppState): string {
  const v = state.shell.voice;
  if (v.mode === 'demo') return 'Demo mode: a fixture transcript and a tone. No microphone, no network.';
  if (v.mode === 'unconfigured') return 'Add an ElevenLabs API key in Settings → Voice. Typing works without it.';
  return 'ElevenLabs Scribe v3 (speech to text) and text to speech, called from the main process with your key. Push-to-talk only.';
}
