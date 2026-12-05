/**
 * Duplicate requests (live finding 2026-12-05, D-072). A follow-up about a
 * running task ("on sheets it shows sera already did it?") was planned as a
 * new lookup, so Sera got a second and third row and iMessage for the same
 * question. Code decides: a new Sera/Seori request that matches one still
 * open for the same construct is not sent again, unless the user asked for
 * it again. Pure.
 */

const STOP = new Set([
  'a', 'an', 'the', 'of', 'on', 'in', 'at', 'to', 'for', 'and', 'or', 'my', 'me', 'i', 'up', 'is', 'are', 'be', 'it', 'its', 'this', 'that', 'what', 'when',
  'please', 'can', 'you', 'your', 'with', 'from', 'by', 'any', 'all', 'about', 'do', 'does', 'find', 'look', 'check', 'tell', 'get', 'list', 'show',
]);

/** Meaningful words of a request (lowercase, no stop words), and its numbers kept apart. */
export function requestWords(text: string): { words: Set<string>; numbers: Set<string> } {
  const tokens = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const words = new Set(tokens.filter((t) => !STOP.has(t)));
  return { words, numbers: new Set(tokens.filter((t) => /\d/.test(t))) };
}

export const SAME_REQUEST_THRESHOLD = 0.6;

/**
 * The same request, reworded? Numbers (course numbers, dates, HW7) must
 * agree exactly; then at least 60% of the meaningful words overlap.
 */
export function sameRequest(a: string, b: string): boolean {
  const x = requestWords(a);
  const y = requestWords(b);
  if (x.words.size === 0 || y.words.size === 0) return false;
  if (x.numbers.size !== y.numbers.size || [...x.numbers].some((n) => !y.numbers.has(n))) return false;
  const shared = [...x.words].filter((w) => y.words.has(w)).length;
  return shared / new Set([...x.words, ...y.words]).size >= SAME_REQUEST_THRESHOLD;
}

/** The user asked for it to be done again ("check again", "re-run", "ask her once more"). */
export function asksAgain(userText: string): boolean {
  return /\b(?:again|re-?(?:check|do|run|send|try)|one more time|once more|another look|fresh look)\b/i.test(userText);
}
