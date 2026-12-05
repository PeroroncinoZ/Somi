/**
 * Deterministic routing (M8 Part 3, D-069). A code-owned table of keywords and
 * phrases → construct, editable in Settings. After the model plans, the table
 * overrides a step's construct when it points at exactly one construct; with
 * no match, or more than one, the model's choice stands. Renderer-safe.
 */
import { z } from 'zod';

export const RouteConstruct = z.enum(['instinct', 'muse', 'desktop']);
export type RouteConstruct = z.infer<typeof RouteConstruct>;

/**
 * A phrase is one or more words (letters, digits, apostrophes), optionally
 * ending in a placeholder like "<app>": then at least one more word must
 * follow ("open <app>" matches "open spotify", not a lone "open").
 */
export const RoutePhrase = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9']+(?: [a-z0-9']+)*(?: <[a-z]+>)?$/, 'Use words (letters and digits), optionally ending with a placeholder such as <app>.');

export const RoutingRule = z.object({ phrase: RoutePhrase, construct: RouteConstruct }).strict();
export type RoutingRule = z.infer<typeof RoutingRule>;
export const RoutingRules = z.array(RoutingRule).max(200);

const rules = (construct: RouteConstruct, phrases: string[]): RoutingRule[] => phrases.map((phrase) => ({ phrase, construct }));

export const DEFAULT_ROUTING_RULES: RoutingRule[] = [
  ...rules('instinct', ['canvas', 'gradescope', 'ed', 'edstem', 'uw', 'myuw', 'course', 'assignment', 'quiz', 'exam', 'midterm', 'homework', 'due', 'grade', 'discussion', 'announcement', 'bank', 'banking', 'balance', 'statement', 'transactions', 'checking account', 'savings', 'credit card', 'charges', 'deposit', 'spending']),
  ...rules('muse', ['calendar', 'event', 'reminder', 'schedule', 'email', 'gmail', 'facebook', 'instagram', 'search', 'news', 'weather', 'book', 'booking', 'flight', 'restaurant']),
  ...rules('desktop', ['open <app>', 'incognito', 'private', 'play <playlist>', 'block <site>', 'limit <site>', 'focus session', 'focus mode']),
];

export const RoutingSettings = z.object({ rules: RoutingRules }).strict();
export type RoutingSettings = z.infer<typeof RoutingSettings>;
export const DEFAULT_ROUTING: RoutingSettings = { rules: DEFAULT_ROUTING_RULES };

/** Lowercase words, punctuation as spaces ("Canvas's HW-3 due?" → canvas's hw 3 due). */
export function routeWords(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** A word matches a phrase word exactly or as a plain plural (quiz → quizzes, grade → grades). */
const sameWord = (w: string, p: string) =>
  w === p || w === `${p}s` || w === `${p}es` || w === `${p}${p.slice(-1)}es` || (p.endsWith('y') && w === `${p.slice(0, -1)}ies`);

/** Does this rule's phrase occur in the words? */
export function phraseMatches(phrase: string, words: readonly string[]): boolean {
  const parts = phrase.split(' ');
  const placeholder = parts[parts.length - 1]!.startsWith('<');
  const needed = placeholder ? parts.slice(0, -1) : parts;
  for (let i = 0; i + needed.length <= words.length; i++) {
    if (!needed.every((p, j) => sameWord(words[i + j]!, p))) continue;
    if (placeholder && i + needed.length >= words.length) continue; // "open" with nothing after it
    return true;
  }
  return false;
}

/** Every construct the table points at for this text, with the phrases that matched. */
export function matchConstructs(text: string, table: readonly RoutingRule[]): Map<RouteConstruct, string[]> {
  const words = routeWords(text);
  const out = new Map<RouteConstruct, string[]>();
  for (const r of table) {
    if (!phraseMatches(r.phrase, words)) continue;
    out.set(r.construct, [...(out.get(r.construct) ?? []), r.phrase]);
  }
  return out;
}

/** The construct, when exactly one matched. */
export function singleConstruct(text: string, table: readonly RoutingRule[]): { construct: RouteConstruct; phrases: string[] } | null {
  const m = matchConstructs(text, table);
  if (m.size !== 1) return null;
  const [construct, phrases] = [...m.entries()][0]!;
  return { construct, phrases };
}

/** A construct the user named outright ("ask Sera …", "have Muse …"), when exactly one. */
export function namedConstruct(text: string): 'instinct' | 'muse' | null {
  const words = routeWords(text);
  const instinct = words.some((w) => w === 'sera' || w === "sera's" || w === 'instinct');
  const muse = words.some((w) => w === 'seori' || w === "seori's" || w === 'muse');
  return instinct === muse ? null : instinct ? 'instinct' : 'muse';
}
