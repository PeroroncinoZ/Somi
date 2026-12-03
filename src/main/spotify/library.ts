/**
 * Finds a Spotify playlist by name (D-065): the user's own playlists first
 * (GET /v1/me/playlists, limit ≤ 50), then a public search
 * (GET /v1/search?type=playlist, limit ≤ 10 since February 2026). Checked
 * against Spotify's Web API reference and the February 2026 Development Mode
 * migration guide on 2026-12-03. Live mode only; demo mode makes no request.
 */
import { z } from 'zod';
import type { ResolveResult } from '../../shared/desktop';
import { matchPlaylist, parseSpotifyLink, SpotifyUri, type SpotifyPlaylist } from '../../shared/spotify';
import { SpotifyAuthError, type SpotifyAuth } from './oauth';

export const SPOTIFY_API = 'https://api.spotify.com/v1';
const PAGE = 50;
/** Up to 200 of your playlists are searched by name. */
const MAX_PAGES = 4;
const SEARCH_LIMIT = 5;
const CACHE_MS = 5 * 60_000;

const PlaylistItem = z.object({ name: z.string(), uri: z.string(), owner: z.object({ display_name: z.string().nullable().optional() }).nullable().optional() }).passthrough();
// Spotify has returned null entries in playlist lists; they are skipped, never fatal.
const Page = z.object({ items: z.array(PlaylistItem.nullable()), next: z.string().nullable().optional() }).passthrough();
const SearchPage = z.object({ playlists: Page.optional() }).passthrough();

function toPlaylists(items: ReadonlyArray<z.infer<typeof PlaylistItem> | null>): SpotifyPlaylist[] {
  const out: SpotifyPlaylist[] = [];
  for (const it of items) {
    if (!it || !SpotifyUri.safeParse(it.uri).success || !it.uri.startsWith('spotify:playlist:')) continue;
    out.push({ name: it.name.slice(0, 200) || 'Untitled playlist', uri: it.uri, owner: it.owner?.display_name?.slice(0, 200) ?? null });
  }
  return out;
}

export class SpotifyLibrary {
  private cache: { at: number; playlists: SpotifyPlaylist[] } | null = null;

  constructor(
    private readonly auth: SpotifyAuth,
    private readonly fetch: typeof globalThis.fetch,
    private readonly live: () => boolean,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** A playlist name or a Spotify link → what to play, a question, or why not. */
  async find(query: string): Promise<ResolveResult> {
    const link = parseSpotifyLink(query);
    if (link) return { kind: 'media', name: 'that Spotify link', uri: link, owner: null, source: 'link' };
    if (!this.live()) return { kind: 'none', reason: 'Finding a playlist by name needs live mode and a connected Spotify account (Settings → Spotify). You can paste a Spotify link instead.' };
    try {
      const mine = matchPlaylist(query, await this.myPlaylists());
      if (mine.kind === 'one') return { kind: 'media', name: mine.playlist.name, uri: mine.playlist.uri, owner: mine.playlist.owner, source: 'library' };
      if (mine.kind === 'many') return { kind: 'many', choices: mine.choices.map((p) => p.name) };
      const found = await this.search(query);
      if (found) return { kind: 'media', name: found.name, uri: found.uri, owner: found.owner, source: 'search' };
      return { kind: 'none', reason: `I couldn't find a Spotify playlist called "${query.slice(0, 60)}".` };
    } catch (e) {
      return { kind: 'none', reason: e instanceof SpotifyAuthError || e instanceof SpotifyApiError ? e.message : 'Spotify could not be reached.' };
    }
  }

  /** Forget the cached playlist list (after reconnecting). */
  clear(): void {
    this.cache = null;
  }

  private async myPlaylists(): Promise<SpotifyPlaylist[]> {
    if (this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.playlists;
    const all: SpotifyPlaylist[] = [];
    let url: string | null = `${SPOTIFY_API}/me/playlists?limit=${PAGE}`;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const parsed = Page.safeParse(await this.get(url));
      if (!parsed.success) throw new SpotifyApiError('Spotify sent a playlist list Somi could not read.');
      all.push(...toPlaylists(parsed.data.items));
      // Only follow Spotify's own next link.
      const next: string | null = parsed.data.next ?? null;
      url = next && next.startsWith(`${SPOTIFY_API}/me/playlists?`) ? next : null;
    }
    this.cache = { at: this.now(), playlists: all };
    return all;
  }

  private async search(query: string): Promise<SpotifyPlaylist | null> {
    const q = query.trim().slice(0, 100);
    const parsed = SearchPage.safeParse(await this.get(`${SPOTIFY_API}/search?${new URLSearchParams({ q, type: 'playlist', limit: String(SEARCH_LIMIT) })}`));
    if (!parsed.success) throw new SpotifyApiError('Spotify sent search results Somi could not read.');
    const results = toPlaylists(parsed.data.playlists?.items ?? []);
    const m = matchPlaylist(q, results);
    // A close name match among the results wins; otherwise Spotify's top result.
    return m.kind === 'one' ? m.playlist : m.kind === 'many' ? m.choices[0]! : (results[0] ?? null);
  }

  private async get(url: string, retried = false): Promise<unknown> {
    const token = await this.auth.accessToken(retried);
    let res: Response;
    try {
      res = await this.fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      throw new SpotifyApiError(`Could not reach Spotify: ${(e as Error).message}`);
    }
    if (res.status === 401 && !retried) return this.get(url, true);
    if (res.status === 403) {
      throw new SpotifyApiError(
        'Spotify refused the request. In Development Mode your Spotify account must be listed under User Management in your developer app, and the app owner needs Spotify Premium.',
      );
    }
    if (res.status === 429) throw new SpotifyApiError('Spotify is rate-limiting requests right now. Try again in a minute.');
    if (!res.ok) throw new SpotifyApiError(`Spotify returned an error (${res.status}).`);
    return res.json().catch(() => null);
  }
}

export class SpotifyApiError extends Error {}
