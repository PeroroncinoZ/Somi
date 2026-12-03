/**
 * Sera heads-ups (D-052). Instinct, when it texts the user a heads-up, also
 * appends a row (time | title | details | source) to a "Heads-ups" tab of the
 * task sheet. Somi only reads that tab. Every field is untrusted text: capped,
 * shown as data, never turned into tasks, grants or model input.
 */
import { z } from 'zod';

export const HEADS_UP_COLUMNS = ['time', 'title', 'details', 'source'] as const;
export const DEFAULT_HEADS_UP_TAB = 'Heads-ups';

export const HeadsUpSettings = z.object({
  enabled: z.boolean(),
  tabName: z.string().trim().min(1).max(100),
});
export type HeadsUpSettings = z.infer<typeof HeadsUpSettings>;
export const DEFAULT_HEADS_UP_SETTINGS: HeadsUpSettings = { enabled: false, tabName: DEFAULT_HEADS_UP_TAB };

export const HEADS_UP_CAPS = { time: 40, title: 120, details: 600, source: 500 } as const;
export const HIDDEN_NOTE = 'Hidden: looked like a code';

/** Header problems for the heads-up tab (empty = OK). */
export function headsUpHeaderProblems(headerRow: readonly unknown[] | undefined): string[] {
  const got = (headerRow ?? []).map((c) => String(c ?? '').trim().toLowerCase());
  const problems: string[] = [];
  HEADS_UP_COLUMNS.forEach((col, i) => {
    if (got[i] !== col) problems.push(`Column ${String.fromCharCode(65 + i)} should be "${col}" (found "${got[i] ?? ''}").`);
  });
  return problems;
}

export const HeadsUpView = z.object({
  id: z.string(),
  time: z.string(),
  title: z.string(),
  details: z.string(),
  source: z.string().nullable(),
  hiddenNote: z.string().nullable(),
  /** Shown as a bubble when first seen (recent and new); false = listed only. */
  bubble: z.boolean(),
  seenAt: z.string(),
  demo: z.boolean(),
});
export type HeadsUpView = z.infer<typeof HeadsUpView>;

export const HeadsUpWatchStatus = z.object({
  state: z.enum(['off', 'unconfigured', 'ok', 'error', 'header', 'demo']),
  message: z.string().nullable(),
  lastCheckAt: z.string().nullable(),
  nextCheckAt: z.string().nullable(),
});
export type HeadsUpWatchStatus = z.infer<typeof HeadsUpWatchStatus>;
