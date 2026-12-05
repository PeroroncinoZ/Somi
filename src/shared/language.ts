/**
 * Sticky reply language (M10 Part A, D-076). Somi replies, in text and
 * speech, in the language the user last spoke or typed, and keeps it until
 * they clearly use another one.
 * - Voice: ElevenLabs Speech to Text's detected language and its confidence
 *   (never forced). Switch only at ≥ 0.8 and a different language.
 * - Typed: the planner's user_language (a BCP-47 code or "unclear"). Switch
 *   only on a clear, different code.
 * - "Always reply in" locks it; detection then changes nothing.
 * Renderer-safe.
 */
import { z } from 'zod';

/** A primary language subtag: "es", "fil", "yue". Stored lowercased, without region. */
export const LanguageCode = z.string().regex(/^[a-z]{2,3}$/);
export type LanguageCode = z.infer<typeof LanguageCode>;

export const LanguageSettings = z
  .object({
    /** The language Somi replies in, detected from the user (default English). */
    current: LanguageCode,
    /** "Always reply in": when set, detection never changes the reply language. */
    lock: LanguageCode.nullable(),
  })
  .strict();
export type LanguageSettings = z.infer<typeof LanguageSettings>;
export const DEFAULT_LANGUAGE_SETTINGS: LanguageSettings = { current: 'en', lock: null };

/** Voice switches only at this Speech to Text confidence or above. */
export const VOICE_MIN_CONFIDENCE = 0.8;

/** ISO 639-3 (and old or alternative codes) → the code Somi stores. ElevenLabs' docs show both "eng" and "en". */
const ALIASES: Record<string, string> = {
  eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it', por: 'pt', nld: 'nl', dut: 'nl', rus: 'ru', ukr: 'uk',
  pol: 'pl', ces: 'cs', cze: 'cs', slk: 'sk', slo: 'sk', ron: 'ro', rum: 'ro', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', ell: 'el', gre: 'el',
  tur: 'tr', ara: 'ar', heb: 'he', iw: 'he', fas: 'fa', per: 'fa', hin: 'hi', ben: 'bn', urd: 'ur', tam: 'ta', tel: 'te', mar: 'mr',
  guj: 'gu', kan: 'kn', mal: 'ml', pan: 'pa', jpn: 'ja', kor: 'ko', zho: 'zh', chi: 'zh', cmn: 'zh', vie: 'vi', tha: 'th', ind: 'id',
  in: 'id', msa: 'ms', may: 'ms', tgl: 'fil', tl: 'fil', swe: 'sv', nor: 'no', nob: 'no', nb: 'no', nno: 'no', nn: 'no', dan: 'da',
  fin: 'fi', hun: 'hu', est: 'et', lav: 'lv', lit: 'lt', cat: 'ca', glg: 'gl', eus: 'eu', baq: 'eu', afr: 'af', swa: 'sw', zul: 'zu',
  xho: 'xh', amh: 'am', isl: 'is', ice: 'is', gle: 'ga', cym: 'cy', wel: 'cy', mkd: 'mk', mac: 'mk', bos: 'bs', sqi: 'sq', alb: 'sq',
  hye: 'hy', arm: 'hy', kat: 'ka', geo: 'ka', aze: 'az', kaz: 'kk', uzb: 'uz', mon: 'mn', nep: 'ne', sin: 'si', khm: 'km', lao: 'lo',
  mya: 'my', bur: 'my', bel: 'be', ltz: 'lb', mlt: 'mt', mri: 'mi', yor: 'yo', hau: 'ha', som: 'so', pus: 'ps', kir: 'ky', tgk: 'tg',
  jav: 'jv', ceb: 'ceb', yue: 'yue', ast: 'ast', oci: 'oc', ori: 'or', asm: 'as', snd: 'sd', lin: 'ln', nya: 'ny',
};

/**
 * A BCP-47 or ISO 639 code → the stored primary subtag, or null when it
 * isn't a language code ("unclear", "", "und", "mul", junk).
 */
export function normalizeLanguage(code: string | null | undefined): LanguageCode | null {
  if (!code) return null;
  const primary = code.trim().replace(/_/g, '-').split('-')[0]!.toLowerCase();
  if (!/^[a-z]{2,3}$/.test(primary) || ['und', 'mul', 'zxx', 'mis'].includes(primary)) return null;
  return ALIASES[primary] ?? primary;
}

/** The language replies use now: the lock, else the detected one. */
export function replyLanguage(s: LanguageSettings): LanguageCode {
  return s.lock ?? s.current;
}

/** After a voice message: the new current language (or the same one). */
export function fromVoice(s: LanguageSettings, code: string | null | undefined, confidence: number | null | undefined): LanguageSettings {
  if (s.lock) return s;
  const lang = normalizeLanguage(code);
  if (!lang || typeof confidence !== 'number' || !(confidence >= VOICE_MIN_CONFIDENCE) || lang === s.current) return s;
  return { ...s, current: lang };
}

/** After a typed message: the planner's user_language, applied only when clear and different. */
export function fromTyped(s: LanguageSettings, userLanguage: string | null | undefined): LanguageSettings {
  if (s.lock || !userLanguage || userLanguage.trim().toLowerCase() === 'unclear') return s;
  const lang = normalizeLanguage(userLanguage);
  if (!lang || lang === s.current) return s;
  return { ...s, current: lang };
}

/** "Spanish", "French"… (English names, from Intl). Falls back to the code. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The tag in front of the user's message (and in phrasing requests). The
 * system prompts hold only fixed sentences about it, never a language value.
 * fixed: a lock, or a voice turn (Speech to Text already decided).
 */
export function replyLanguageTag(code: LanguageCode, fixed: boolean): string {
  return fixed ? `<reply_language fixed="true">${code}</reply_language>` : `<reply_language>${code}</reply_language>`;
}

/** Languages offered for "Always reply in" (ElevenLabs' multilingual speech list plus a few). */
export const LOCKABLE_LANGUAGES: readonly LanguageCode[] = [
  'en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'no', 'da', 'fi', 'cs', 'sk', 'ro', 'bg', 'hr', 'hu', 'el', 'tr', 'ru', 'uk',
  'ar', 'hi', 'ta', 'id', 'ms', 'fil', 'vi', 'ja', 'ko', 'zh',
];
