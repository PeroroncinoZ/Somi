/**
 * Cleans Heads-ups tab rows (D-052): caps, https-only source, code-like fields
 * hidden, and a content hash for dedupe. Runtime only (uses node:crypto).
 */
import { createHash } from 'node:crypto';
import { HEADS_UP_CAPS } from '../shared/heads-up';

export interface HeadsUpRow {
  hash: string;
  time: string;
  title: string;
  details: string;
  /** https only; anything else is dropped. */
  source: string | null;
  /** Fields not shown because they looked like a password or code. */
  hiddenFields: ('time' | 'title' | 'details' | 'source')[];
  /** Parsed time, when the time column is a recognizable date-time. */
  timeMs: number | null;
}

const oneLine = (s: string, cap: number) => s.replace(/\s+/g, ' ').trim().slice(0, cap);

const SECRET_LABEL = /\b(pass(word|code)?|passwd|pin|otp|one[- ]time code|verification code|2fa|mfa|security code)\b/i;
const CODE_CONTEXT = /\b(duo|code|passcode|otp|2fa|mfa|verification)\b/i;
const DIGIT_CODE = /(?<!\d)\d{6,8}(?!\d)/;

/** A field that looks like it carries a secret: labeled as one, or a 6–8 digit code in a row about Duo or codes. */
export function looksLikeSecret(field: string, rowText: string): boolean {
  if (SECRET_LABEL.test(field) && /[:=]\s*\S/.test(field)) return true;
  if (SECRET_LABEL.test(field) && DIGIT_CODE.test(field)) return true;
  return DIGIT_CODE.test(field) && CODE_CONTEXT.test(rowText);
}

/** The time column as a timestamp, if it is one (ISO 8601, or anything Date parses unambiguously). */
export function parseHeadsUpTime(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  if (!/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|[A-Za-z]{3,9} \d{1,2},? \d{4}/.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * One sheet row → a cleaned heads-up, or null for an empty row. The hash
 * covers the four trimmed fields (not the row number), so reordering or
 * deleting rows never makes an old heads-up look new.
 */
export function cleanHeadsUpRow(values: readonly unknown[] | undefined): HeadsUpRow | null {
  const cell = (i: number) => (values && values[i] != null ? String(values[i]) : '');
  const raw = { time: cell(0).trim(), title: cell(1).trim(), details: cell(2).trim(), source: cell(3).trim() };
  if (!raw.time && !raw.title && !raw.details && !raw.source) return null;
  const hash = createHash('sha256').update([raw.time, raw.title, raw.details, raw.source].join('\u0000')).digest('hex').slice(0, 32);
  const rowText = `${raw.title} ${raw.details}`;
  const hiddenFields: HeadsUpRow['hiddenFields'] = [];
  const keep = (name: 'time' | 'title' | 'details' | 'source', value: string, cap: number) => {
    if (value && name !== 'time' && looksLikeSecret(value, rowText)) {
      hiddenFields.push(name);
      return '';
    }
    return oneLine(value, cap);
  };
  const title = keep('title', raw.title, HEADS_UP_CAPS.title);
  const details = keep('details', raw.details, HEADS_UP_CAPS.details);
  let source: string | null = null;
  try {
    const u = new URL(raw.source);
    if (u.protocol === 'https:' && raw.source.length <= HEADS_UP_CAPS.source) source = u.toString();
  } catch {
    source = null;
  }
  const time = oneLine(raw.time, HEADS_UP_CAPS.time);
  return { hash, time, title, details, source, hiddenFields, timeMs: parseHeadsUpTime(time) };
}

