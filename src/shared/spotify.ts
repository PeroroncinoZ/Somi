import { z } from 'zod';
import { hasControlChars, MAX_CHOICES, SPOTIFY_URI_RE } from './desktop';

/**
 * Spotify (D-065). Somi finds a playlist through the Spotify Web API (main
 * only, with the user's own developer app and PKCE sign-in), then tells the
 * Spotify Mac app to play it via AppleScript with the URI passed as an
 * argument. Only the four Spotify URI shapes below are ever played.
 */

export const SPOTIFY_BUNDLE_ID = 'com.spotify.client';

/**
 * The sign-in redirect, with a fixed port: the developer dashboard rejects a
 * loopback URI without one as "not secure" (observed 2026-12-03, although the
 * docs allow it). It goes in the dashboard exactly as written.
 */
export const SPOTIFY_REDIRECT_PORT = 47823;
export const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}/callback`;

export const SpotifyUri = z.string().regex(SPOTIFY_URI_RE, 'not a Spotify URI');
export type SpotifyUri = z.infer<typeof SpotifyUri>;

/** A Spotify developer app's Client ID (32 hex characters). Public in PKCE, so not a secret. */
export const SpotifyClientId = z.string().trim().regex(/^[0-9a-f]{32}$/i, 'A Spotify Client ID is 32 letters and digits, from your app in the Spotify developer dashboard.');

/** A spotify: URI or an open.spotify.com link (with or without intl-xx/ and ?si=…) → the URI, else null. */
export function parseSpotifyLink(text: string): SpotifyUri | null {
  const t = text.trim().replace(/^<|>$/g, '');
  const uri = /^spotify:(playlist|album|artist|track):([A-Za-z0-9]{22})$/.exec(t);
  if (uri) return `spotify:${uri[1]}:${uri[2]}`;
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com' || url.username || url.password) return null;
  const m = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album|artist|track)\/([A-Za-z0-9]{22})\/?$/i.exec(url.pathname);
  return m ? `spotify:${m[1]!.toLowerCase()}:${m[2]}` : null;
}

/** A playlist from the user's library or a search, as main reports it. */
export interface SpotifyPlaylist {
  name: string;
  uri: SpotifyUri;
  owner: string | null;
}

/** "my study mix playlist on spotify" → "study mix". */
export function normalizePlaylistName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[“”"'‘’]/g, '')
    .replace(/\s+(?:on|in|from|with)\s+spotify$/, '')
    .replace(/^(?:my|the)\s+/, '')
    .replace(/\s+playlist$/, '')
    .replace(/^playlist\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type PlaylistMatch = { kind: 'one'; playlist: SpotifyPlaylist } | { kind: 'none' } | { kind: 'many'; choices: SpotifyPlaylist[] };

/** Exact name, then unique prefix, then every word present. Several → up to 5 choices. */
export function matchPlaylist(query: string, playlists: readonly SpotifyPlaylist[]): PlaylistMatch {
  const q = normalizePlaylistName(query);
  if (!q || q.length > 100 || hasControlChars(q)) return { kind: 'none' };
  const norm = (p: SpotifyPlaylist) => normalizePlaylistName(p.name);
  const pick = (list: SpotifyPlaylist[]): PlaylistMatch | null => {
    const seen = new Set<string>();
    const u = list.filter((p) => !seen.has(p.uri) && seen.add(p.uri));
    if (u.length === 1) return { kind: 'one', playlist: u[0]! };
    if (u.length > 1) return { kind: 'many', choices: u.slice(0, MAX_CHOICES) };
    return null;
  };
  // Same name twice (yours first, then search results): the first one, not a question between identical names.
  const exact = playlists.find((p) => norm(p) === q);
  if (exact) return { kind: 'one', playlist: exact };
  const prefix = pick(playlists.filter((p) => norm(p).startsWith(q)));
  if (prefix) return prefix;
  const words = q.split(' ').filter((w) => w.length > 1);
  if (words.length > 0) {
    const all = pick(playlists.filter((p) => words.every((w) => norm(p).includes(w))));
    if (all) return all;
  }
  return { kind: 'none' };
}

/** Settings → Spotify, as main reports it (no tokens, no Client ID). */
export const SpotifyShellStatus = z.object({
  clientConfigured: z.boolean(),
  connected: z.boolean(),
  connecting: z.boolean(),
  error: z.string().nullable(),
  /** Whether the Spotify app is installed on this Mac (main's app scan). */
  appInstalled: z.boolean(),
});
export type SpotifyShellStatus = z.infer<typeof SpotifyShellStatus>;

export const DEFAULT_SPOTIFY_STATUS: SpotifyShellStatus = { clientConfigured: false, connected: false, connecting: false, error: null, appInstalled: false };
