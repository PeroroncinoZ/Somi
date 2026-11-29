import { z } from 'zod';

/**
 * Allowlisted desktop tools (SOMI_DESIGN.md §11). No shell strings: URLs are
 * parsed and restricted to http/https; apps are resolved from a fixed table
 * of bundle identifiers and launched with `open -b <bundleId>` via execFile.
 */
export const KNOWN_APPS = {
  safari: { label: 'Safari', bundleId: 'com.apple.Safari' },
  calendar: { label: 'Calendar', bundleId: 'com.apple.iCal' },
  notes: { label: 'Notes', bundleId: 'com.apple.Notes' },
  finder: { label: 'Finder', bundleId: 'com.apple.finder' },
  chrome: { label: 'Google Chrome', bundleId: 'com.google.Chrome' },
  music: { label: 'Music', bundleId: 'com.apple.Music' },
} as const;
export type AppId = keyof typeof KNOWN_APPS;
export const AppIdSchema = z.enum(Object.keys(KNOWN_APPS) as [AppId, ...AppId[]]);

export const DesktopRequest = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('open_url'), url: z.string().max(2048) }).strict(),
  z.object({ tool: z.literal('open_app'), app: AppIdSchema }).strict(),
]);
export type DesktopRequest = z.infer<typeof DesktopRequest>;

export const DesktopResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), detail: z.string(), dryRun: z.boolean() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type DesktopResult = z.infer<typeof DesktopResult>;

/** Returns a normalized http(s) URL or null. Bare hostnames get https://. */
export function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null; // no embedded credentials
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
  return url.toString();
}

export function resolveAppId(name: string): AppId | null {
  const key = name.trim().toLowerCase().replace(/\.app$/, '');
  if (key in KNOWN_APPS) return key as AppId;
  const byLabel = (Object.entries(KNOWN_APPS) as [AppId, { label: string }][]).find(
    ([, v]) => v.label.toLowerCase() === key,
  );
  return byLabel ? byLabel[0] : null;
}
