import { z } from 'zod';

/**
 * Desktop tools (SOMI_DESIGN.md §11, DECISIONS D-060). No shell strings: URLs
 * are parsed and restricted to http/https; apps are resolved against the .app
 * bundles main found installed on this Mac and launched with
 * `open -b <bundleId>` (or `open -a <bundle path>`) via execFile.
 */

/** One .app bundle from main's scan of the application folders. */
export const InstalledApp = z
  .object({
    /** The bundle's file name without ".app" (what Finder shows). */
    name: z.string().min(1).max(200),
    /** Other names from Info.plist (CFBundleDisplayName / CFBundleName), for matching only. */
    aliases: z.array(z.string().max(200)).max(4).default([]),
    bundleId: z.string().max(255).nullable(),
    /** Absolute path of the .app bundle. */
    path: z.string().min(1).max(1024),
  })
  .strict();
export type InstalledApp = z.infer<typeof InstalledApp>;

/** What a step stores and main re-checks against its current scan before launching. */
export const AppRef = z.object({ name: z.string().min(1).max(200), bundleId: z.string().max(255).nullable(), path: z.string().min(1).max(1024) }).strict();
export type AppRef = z.infer<typeof AppRef>;

const OptionalUrl = z.string().max(2048).nullable();

/** The only Spotify URIs Somi plays (D-065). Lives here so spotify.ts can import desktop.ts without a cycle. */
export const SPOTIFY_URI_RE = /^spotify:(playlist|album|artist|track):[A-Za-z0-9]{22}$/;
const SpotifyUriSchema = z.string().regex(SPOTIFY_URI_RE, 'not a Spotify URI');

export const DesktopRequest = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('open_url'), url: z.string().max(2048) }).strict(),
  z.object({ tool: z.literal('open_app'), app: AppRef }).strict(),
  /** A private window; url null → a blank one. */
  z.object({ tool: z.literal('open_private'), browser: AppRef, url: OptionalUrl }).strict(),
  /** A normal window in the named browser; url null → just open the browser. */
  z.object({ tool: z.literal('open_url_in'), browser: AppRef, url: OptionalUrl }).strict(),
  /** Play a playlist (or album, artist, track) in the Spotify app; name is for messages only (D-065). */
  z.object({ tool: z.literal('play_spotify'), uri: SpotifyUriSchema, name: z.string().min(1).max(200) }).strict(),
]);
export type DesktopRequest = z.infer<typeof DesktopRequest>;

export const DesktopResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), detail: z.string(), dryRun: z.boolean() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type DesktopResult = z.infer<typeof DesktopResult>;

/**
 * Planning asks main to resolve a name: against the installed apps (empty
 * browser name → the default browser), or a Spotify playlist name or link
 * against the user's Spotify library and search (D-065).
 */
export const ResolveRequest = z.object({ role: z.enum(['app', 'browser', 'spotify']), name: z.string().max(300) }).strict();
export type ResolveRequest = z.infer<typeof ResolveRequest>;

export const ResolveResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('one'), app: AppRef, privateWindows: z.boolean() }).strict(),
  /** A Spotify item to play: from a pasted link, the user's own playlists, or a public search. */
  z
    .object({
      kind: z.literal('media'),
      name: z.string().min(1).max(200),
      uri: SpotifyUriSchema,
      owner: z.string().max(200).nullable(),
      source: z.enum(['link', 'library', 'search']),
    })
    .strict(),
  z.object({ kind: z.literal('none'), reason: z.string().max(300) }).strict(),
  z.object({ kind: z.literal('many'), choices: z.array(z.string().max(200)).max(5) }).strict(),
]);
export type ResolveResult = z.infer<typeof ResolveResult>;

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

// ---------------------------------------------------------------------------
// Browsers (code-owned; flags checked against each vendor's documentation, D-060).

export interface BrowserSpec {
  label: string;
  /** Launch arguments for a private window, before the URL; null → not supported (Somi offers a normal window). */
  privateArgs: readonly string[] | null;
}

export const BROWSERS: Readonly<Record<string, BrowserSpec>> = {
  'com.google.Chrome': { label: 'Google Chrome', privateArgs: ['--incognito'] },
  'com.brave.Browser': { label: 'Brave', privateArgs: ['--incognito'] },
  'org.chromium.Chromium': { label: 'Chromium', privateArgs: ['--incognito'] },
  'com.vivaldi.Vivaldi': { label: 'Vivaldi', privateArgs: ['--incognito'] },
  'com.microsoft.edgemac': { label: 'Microsoft Edge', privateArgs: ['--inprivate'] },
  'org.mozilla.firefox': { label: 'Firefox', privateArgs: ['--private-window'] },
  'com.apple.Safari': { label: 'Safari', privateArgs: null },
  'company.thebrowser.Browser': { label: 'Arc', privateArgs: null },
  'com.operasoftware.Opera': { label: 'Opera', privateArgs: null },
  'com.kagi.kagimacOS': { label: 'Orion', privateArgs: null },
  'com.duckduckgo.macos.browser': { label: 'DuckDuckGo', privateArgs: null },
  'app.zen-browser.zen': { label: 'Zen', privateArgs: null },
};

export function browserSpec(bundleId: string | null): BrowserSpec | null {
  return bundleId ? (BROWSERS[bundleId] ?? null) : null;
}

/** "url=<url or empty>; browser=<name or empty>" → parts, or null when it isn't that shape. */
export function parseBrowserInstruction(instruction: string): { url: string; browser: string } | null {
  const out: Record<string, string> = {};
  for (const part of instruction.split(';')) {
    const m = /^\s*(url|browser)\s*=\s*(.*?)\s*$/i.exec(part);
    if (m) out[m[1]!.toLowerCase()] = m[2]!;
    else if (part.trim()) return null;
  }
  if (!('url' in out) && !('browser' in out)) return null;
  return { url: out.url ?? '', browser: out.browser ?? '' };
}

// ---------------------------------------------------------------------------
// Resolving a spoken or typed app name against the scan.

/** Common names people say → the app's bundle name. */
export const APP_ALIASES: Readonly<Record<string, string>> = {
  'vs code': 'visual studio code',
  vscode: 'visual studio code',
  code: 'visual studio code',
  chrome: 'google chrome',
  edge: 'microsoft edge',
  settings: 'system settings',
  'system preferences': 'system settings',
  word: 'microsoft word',
  excel: 'microsoft excel',
  powerpoint: 'microsoft powerpoint',
  outlook: 'microsoft outlook',
  teams: 'microsoft teams',
  imessage: 'messages',
  itunes: 'music',
};

export const MAX_CHOICES = 5;

/** True when `s` has a control character (C0 or DEL). */
export function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

export function normalizeAppName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\.app$/, '')
    .replace(/^the\s+/, '')
    .replace(/\s+app$/, '')
    .replace(/\s+/g, ' ');
}

export type AppMatch = { kind: 'one'; app: InstalledApp } | { kind: 'none' } | { kind: 'many'; choices: InstalledApp[] };

/**
 * Case-insensitive; ignores ".app"; alias table; then unique prefix. Names
 * containing a path separator or control characters never match anything.
 */
export function matchApp(query: string, apps: readonly InstalledApp[]): AppMatch {
  const q = normalizeAppName(query);
  if (!q || q.length > 100 || /[/\\]/.test(q) || hasControlChars(q)) return { kind: 'none' };
  const names = (a: InstalledApp) => [a.name, ...a.aliases].map(normalizeAppName);
  const unique = (list: InstalledApp[]) => {
    // The same app can sit in two folders; keep the first (scan order is the folder priority).
    const seen = new Set<string>();
    return list.filter((a) => {
      const key = a.bundleId ?? a.path;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const pick = (list: InstalledApp[]): AppMatch | null => {
    const u = unique(list);
    if (u.length === 1) return { kind: 'one', app: u[0]! };
    if (u.length > 1) return { kind: 'many', choices: u.slice(0, MAX_CHOICES) };
    return null;
  };
  const exactName = pick(apps.filter((a) => normalizeAppName(a.name) === q));
  if (exactName) return exactName;
  const exactAny = pick(apps.filter((a) => names(a).includes(q)));
  if (exactAny) return exactAny;
  const alias = APP_ALIASES[q];
  if (alias) {
    const viaAlias = pick(apps.filter((a) => names(a).includes(alias)));
    if (viaAlias) return viaAlias;
  }
  if (q.length >= 2) {
    const prefix = pick(apps.filter((a) => names(a).some((n) => n.startsWith(q))));
    if (prefix) return prefix;
  }
  return { kind: 'none' };
}

export function toAppRef(app: InstalledApp): AppRef {
  return { name: app.name, bundleId: app.bundleId, path: app.path };
}
