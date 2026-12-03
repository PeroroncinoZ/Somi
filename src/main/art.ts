/**
 * Character art at runtime (D-034, M7). The packaged app contains no art: it
 * is built with SOMI_EXCLUDE_ART=1. `npm run install-art` copies the local,
 * downscaled art into <data dir>/character/, and main serves those files
 * (and nothing else) on the read-only somi-art:// scheme. The sandboxed
 * preload learns which files exist from a launch argument.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ART_SCHEME = 'somi-art';
/** Art stems are plain lowercase file names, e.g. "face-look". */
export const ART_STEM = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const ART_ARG_PREFIX = '--somi-art=';

export function artDir(dataDir: string): string {
  return join(dataDir, 'character');
}

/** Stems of the .png files present (sorted); [] when the folder is missing. */
export function listArtStems(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.png'))
      .map((f) => f.slice(0, -4))
      .filter((s) => ART_STEM.test(s))
      .sort()
      .slice(0, 64);
  } catch {
    return [];
  }
}

/** somi-art://character/<stem>.png → the file's bytes, or null for anything else. */
export function readArt(dir: string, url: string): Buffer | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${ART_SCHEME}:` || u.hostname !== 'character' || u.search || u.hash) return null;
  const m = /^\/([a-z0-9][a-z0-9-]{0,40})\.png$/.exec(u.pathname);
  if (!m) return null;
  const file = join(dir, `${m[1]}.png`);
  if (!existsSync(file)) return null;
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

/** The renderer-side map key for a stem, matching art-files.ts' glob keys. */
export function artUrl(stem: string): string {
  return `${ART_SCHEME}://character/${stem}.png`;
}
