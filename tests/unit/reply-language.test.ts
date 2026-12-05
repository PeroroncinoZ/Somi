/**
 * M10 Part A (D-076): sticky reply language. Fake Speech to Text and model.
 */
import { describe, expect, it, vi } from 'vitest';
import { REPLY_IN_ENGLISH, rowInstruction } from '../../src/adapters/muse-bridge';
import { ClaudeProvider } from '../../src/agents/model-planner';
import { FOCUS_LINE_SYSTEM, PHRASE_SYSTEM, PLAN_SYSTEM, REPLY_LANGUAGE_RULE, SUMMARY_SYSTEM } from '../../src/agents/persona';
import { FixtureSpeechProvider } from '../../src/main/voice/provider';
import { VoiceService } from '../../src/main/voice/service';
import { DEFAULT_LANGUAGE_SETTINGS, fromTyped, fromVoice, languageName, normalizeLanguage, replyLanguage, replyLanguageTag } from '../../src/shared/language';
import type { MessageView } from '../../src/shared/schemas';
import { DEFAULT_VOICE_SETTINGS, ttsModelFor, type VoiceSettings } from '../../src/shared/voice';
import { FakeModel } from '../fake-model';

const EN = DEFAULT_LANGUAGE_SETTINGS;

describe('detecting the language', () => {
  it('voice switches only at ≥ 0.8 and a different language', () => {
    expect(fromVoice(EN, 'spa', 0.9).current).toBe('es');
    expect(fromVoice(EN, 'es', 0.8).current).toBe('es');
    expect(fromVoice(EN, 'es', 0.6)).toBe(EN);
    expect(fromVoice(EN, 'es', null)).toBe(EN);
    expect(fromVoice(EN, null, 0.99)).toBe(EN);
    const es = { current: 'es', lock: null };
    expect(fromVoice(es, 'eng', 0.95).current).toBe('en');
    expect(fromVoice(es, 'es', 0.99)).toBe(es);
  });

  it('typed: only a clear, different code switches; "unclear" or junk keeps it', () => {
    expect(fromTyped(EN, 'unclear')).toBe(EN);
    expect(fromTyped(EN, 'UNCLEAR')).toBe(EN);
    expect(fromTyped(EN, undefined)).toBe(EN);
    expect(fromTyped(EN, 'und')).toBe(EN);
    expect(fromTyped(EN, 'not a code')).toBe(EN);
    expect(fromTyped(EN, 'fr').current).toBe('fr');
    expect(fromTyped(EN, 'fr-CA').current).toBe('fr');
    expect(fromTyped(EN, 'en-US')).toBe(EN);
  });

  it('the lock overrides detection and is what replies use', () => {
    const locked = { current: 'en', lock: 'de' };
    expect(fromVoice(locked, 'es', 0.99)).toBe(locked);
    expect(fromTyped(locked, 'fr')).toBe(locked);
    expect(replyLanguage(locked)).toBe('de');
    expect(replyLanguage({ current: 'es', lock: null })).toBe('es');
  });

  it('normalizes ISO 639-3 and BCP-47 to one stored code', () => {
    expect(normalizeLanguage('spa')).toBe('es');
    expect(normalizeLanguage('pt_BR')).toBe('pt');
    expect(normalizeLanguage('tl')).toBe('fil');
    expect(normalizeLanguage('nb')).toBe('no');
    expect(normalizeLanguage('mul')).toBeNull();
    expect(languageName('es')).toBe('Spanish');
  });
});

describe('system prompts hold no language value', () => {
  it('each has the one fixed sentence and no language in its tag', () => {
    for (const p of [PLAN_SYSTEM, PHRASE_SYSTEM, SUMMARY_SYSTEM, FOCUS_LINE_SYSTEM]) {
      expect(p).toContain(REPLY_LANGUAGE_RULE);
      expect(p).not.toMatch(/<reply_language[^>]*>\s*[a-z]{2,3}\s*<\/reply_language>/i);
    }
    expect(REPLY_LANGUAGE_RULE).toBe('Write the reply in the language given in <reply_language>.');
    // Step instructions for Sera and Seori stay English.
    expect(PLAN_SYSTEM).toMatch(/instruction: .*always written in English/);
  });

  it('the language goes with the user turn in phrasing, summary and focus-line calls', async () => {
    const model = new FakeModel();
    model.phrases.push({ ok: true, output: null, text: 'Listo.', usage: { inputTokens: 1, outputTokens: 1 } });
    model.phrases.push({ ok: true, output: null, text: 'Resumen.', usage: { inputTokens: 1, outputTokens: 1 } });
    model.phrases.push({ ok: true, output: null, text: '¡Fuera de ahí!', usage: { inputTokens: 1, outputTokens: 1 } });
    const p = new ClaudeProvider(model);
    const ctx = { replyLanguage: { code: 'es', fixed: false }, modelAllowed: () => null, recordUsage: () => {} };
    await p.phrase({ title: 'Sera: check grades', construct: 'Sera', outcome: 'completed', result: 'A-' }, ctx);
    await p.summarize({ routine: 'Morning', sections: [{ construct: 'Seori', outcome: 'completed', result: 'Sunny' }], missing: [], followUp: false }, ctx);
    await p.focusLine({ site: 'youtube', minutes: 40, deadline: null }, ctx);
    expect(model.requests.map((r) => r.messages[0]!.content.split('\n')[0])).toEqual(Array(3).fill('<reply_language>es</reply_language>'));
  });

  it('the tag marks a lock or a voice turn as fixed', () => {
    expect(replyLanguageTag('es', false)).toBe('<reply_language>es</reply_language>');
    expect(replyLanguageTag('de', true)).toBe('<reply_language fixed="true">de</reply_language>');
  });
});

describe('sheet rows stay English', () => {
  it('every request row says "Reply in English."; connection tests are untouched', () => {
    const id = 'SOMI-20261205-ABCDEFGH';
    expect(rowInstruction({ agent: 'instinct', museTaskId: id, instruction: 'list due dates', readOnly: true }).endsWith(REPLY_IN_ENGLISH)).toBe(true);
    expect(rowInstruction({ agent: 'muse', museTaskId: id, instruction: 'summarize the news' })).toBe(`summarize the news\n${REPLY_IN_ENGLISH}`);
    expect(rowInstruction({ agent: 'instinct', museTaskId: id, kind: 'connection_test', instruction: 'Connection test' })).not.toContain(REPLY_IN_ENGLISH);
  });
});

describe('speech model for the reply language', () => {
  it('keeps your model when it speaks the language, else one that does, else none', () => {
    expect(ttsModelFor('en', 'eleven_v4_turbo')).toBe('eleven_v4_turbo');
    expect(ttsModelFor('es', 'eleven_multilingual_v2')).toBe('eleven_multilingual_v2');
    expect(ttsModelFor('hu', 'eleven_multilingual_v2')).toBe('eleven_flash_v2_5');
    expect(ttsModelFor('th', 'eleven_flash_v2_5')).toBe('eleven_v4_turbo');
    expect(ttsModelFor('am', 'eleven_v4_turbo')).toBeNull(); // Amharic: in no list Somi can stand behind
  });
});

function voice(lang: () => string) {
  const live = new FixtureSpeechProvider();
  Object.defineProperty(live, 'kind', { value: 'elevenlabs' });
  const settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, speakReplies: true, voiceId: 'VOICEid0001', voiceName: 'Test', ttsModel: 'eleven_multilingual_v2' };
  const svc = new VoiceService({
    live: () => true,
    getKey: () => 'sk_TESTKEYdonotuse0123456789abcdefABCDEF',
    secureStorageAvailable: () => true,
    settings: () => settings,
    createProvider: () => live,
    fixture: new FixtureSpeechProvider(),
    mic: { status: () => 'granted', ask: vi.fn(async () => true) },
    usage: { load: () => null, save: () => {} },
    playback: { play: () => true, stop: () => {} },
    now: () => new Date('2026-12-05T20:00:00.000Z'),
    onChange: () => {},
    replyLanguage: lang,
  });
  return { svc, live };
}
const msg = (id: string): MessageView => ({ id, role: 'somi', content: id, createdAt: '2026-12-05T20:00:00.000Z', taskId: null, speech: `speech ${id}` });

describe('voice service', () => {
  it('hands the detected language to the chat message that is exactly the transcript, once; an edited transcript counts as typed', async () => {
    const { svc, live } = voice(() => 'en');
    live.transcripts.push('¿Cuándo es mi examen de química?');
    live.languages.push({ language: 'spa', probability: 0.91 });
    const cap = await svc.beginCapture('hotkey', { webContentsId: 3, senderVisible: true, senderFocused: true });
    if (!cap.ok) throw new Error('no capture');
    await svc.transcribe({ sessionId: cap.value.sessionId, audio: new Uint8Array([1]), mime: 'audio/webm', durationMs: 1000 });
    expect(svc.takeVoiceLanguage('¿Cuándo es mi examen de química? (edited)')).toBeNull();
    expect(svc.takeVoiceLanguage('¿Cuándo es mi examen de química?')).toEqual({ language: 'spa', probability: 0.91 });
    expect(svc.takeVoiceLanguage('¿Cuándo es mi examen de química?')).toBeNull();
  });

  it("speaks with a model that knows the reply language; a language none speaks shows text only and says so once", async () => {
    let lang = 'hu';
    const { svc, live } = voice(() => lang);
    svc.onMessages([]);
    svc.onMessages([msg('m1')]);
    await vi.waitFor(() => expect(live.spoken).toHaveLength(1));
    expect(live.spoken[0]!.model).toBe('eleven_flash_v2_5');
    svc.playbackEnded('m1', false);
    lang = 'am';
    expect(await svc.speak('m2', 'ሰላም')).toMatchObject({ ok: false });
    expect(svc.status().message).toBe("ElevenLabs can't speak Amharic with Somi's speech models, so replies in Amharic are shown as text only.");
    svc.stopSpeaking();
    // Said once per language: a second unspeakable reply doesn't repeat the note.
    (svc as unknown as { message: string | null }).message = null;
    await svc.speak('m3', 'ሰላም');
    expect(svc.status().message).toBeNull();
    expect(live.spoken).toHaveLength(1);
    // The Settings preview is English text: always the user's own model.
    await svc.preview();
    expect(live.spoken.at(-1)!.model).toBe('eleven_multilingual_v2');
  });
});
