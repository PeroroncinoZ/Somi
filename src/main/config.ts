import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { AppIdSchema } from '../shared/desktop';

/**
 * Local, non-secret configuration. Looked up (first match wins) at
 * $SOMI_CONFIG, <dataDir>/somi.config.json, then <appRoot>/config/somi.local.json.
 * Missing or invalid config falls back to demo defaults with a warning.
 * Secrets never belong here (credentials go to Keychain in later milestones).
 */
export const SomiConfig = z.object({
  mode: z.enum(['demo', 'live']).default('demo'),
  desktop: z
    .object({
      allowedApps: z.array(AppIdSchema).default(['safari', 'calendar', 'notes', 'finder']),
      dryRun: z.boolean().default(false),
    })
    .default({ allowedApps: ['safari', 'calendar', 'notes', 'finder'], dryRun: false }),
  modelProvider: z.object({ provider: z.string(), model: z.string() }).partial().optional(),
});
export type SomiConfig = z.infer<typeof SomiConfig>;

export interface LoadedConfig {
  config: SomiConfig;
  source: string | null;
  warnings: string[];
}

export function loadConfig(dataDir: string, appRoot: string, env: NodeJS.ProcessEnv = process.env): LoadedConfig {
  const candidates = [env.SOMI_CONFIG, join(dataDir, 'somi.config.json'), join(appRoot, 'config', 'somi.local.json')].filter(
    (p): p is string => Boolean(p),
  );
  const warnings: string[] = [];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const parsed = SomiConfig.safeParse(raw);
      if (!parsed.success) {
        warnings.push(`Ignoring invalid config at ${path}: ${z.prettifyError(parsed.error)}`);
        continue;
      }
      return finalize(parsed.data, path, warnings, env);
    } catch (err) {
      warnings.push(`Could not read config at ${path}: ${(err as Error).message}`);
    }
  }
  return finalize(SomiConfig.parse({}), null, warnings, env);
}

function finalize(config: SomiConfig, source: string | null, warnings: string[], env: NodeJS.ProcessEnv): LoadedConfig {
  if (config.mode === 'live') {
    warnings.push('The config file cannot enable live mode; use Settings → Mode. Running with the saved preference.');
    config = { ...config, mode: 'demo' };
  }
  if (env.SOMI_FORCE_DEMO === '1') config = { ...config, mode: 'demo' };
  if (env.SOMI_DESKTOP_DRY_RUN === '1') config = { ...config, desktop: { ...config.desktop, dryRun: true } };
  return { config, source, warnings };
}
