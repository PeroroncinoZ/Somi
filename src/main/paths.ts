import { join, resolve } from 'node:path';

/**
 * Data directory selection. Tests and development never share the packaged
 * app's data: SOMI_DATA_DIR wins; an unpackaged run uses "<userData> Dev".
 */
export function resolveDataDir(opts: { envDir: string | undefined; isPackaged: boolean; defaultUserData: string }): string {
  if (opts.envDir) return resolve(opts.envDir);
  if (opts.isPackaged) return opts.defaultUserData;
  return join(opts.defaultUserData, '..', 'Somi Dev');
}
