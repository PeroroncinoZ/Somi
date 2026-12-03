/**
 * "Delete all Somi data" (M7). Removes everything in Somi's data folder (the
 * database with chat, tasks and settings, the encrypted secrets, voice usage,
 * the config file and Chromium's storage), except the character art, which
 * is not personal data. External effects already performed are not undone.
 */
import { readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

export const KEEP_ON_RESET = ['character'] as const;

/** Refuses obviously wrong folders (home, root, a shallow path) so a bad SOMI_DATA_DIR can't wipe them. */
export function isSafeDataDir(dir: string, home = homedir()): boolean {
  const abs = resolve(dir);
  if (abs === resolve(home) || abs === sep) return false;
  if (abs.split(sep).filter(Boolean).length < 3) return false;
  const name = basename(abs);
  return name === 'Somi' || name === 'Somi Dev' || name.startsWith('somi-');
}

/** Deletes every entry in `dir` except those in `keep`; returns the names removed. */
export function wipeDataDir(dir: string, keep: readonly string[] = KEEP_ON_RESET, home = homedir()): string[] {
  if (!isSafeDataDir(dir, home)) throw new Error(`Refusing to delete ${dir}: it doesn't look like Somi's data folder.`);
  const removed: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return removed;
  }
  for (const name of entries) {
    if (keep.includes(name)) continue;
    rmSync(join(dir, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed.sort();
}

export const NOT_UNDONE =
  'Things Somi already did outside this Mac stay as they are: calendar events, rows in the task sheet, emails to Muse and iMessages to Sera are not undone. ' +
  'To revoke Google access too, use Disconnect Google first, or remove Somi at myaccount.google.com/permissions.';
