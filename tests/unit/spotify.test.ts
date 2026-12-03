import { describe, expect, it, vi } from 'vitest';
import { DesktopExecutor, SPOTIFY_PLAY_SCRIPT, type ScriptRun } from '../../src/main/desktop-tools';
import { SpotifyLibrary } from '../../src/main/spotify/library';
import { SPOTIFY_SCOPES, SpotifyAuth } from '../../src/main/spotify/oauth';
import { MemorySecretStore } from '../../src/main/secret-store';
import { DesktopRequest } from '../../src/shared/desktop';
import { matchPlaylist, normalizePlaylistName, parseSpotifyLink, SPOTIFY_BUNDLE_ID, SPOTIFY_REDIRECT_URI, type SpotifyPlaylist } from '../../src/shared/spotify';
import { FAKE_APPS } from '../helpers';

const CLIENT_ID = '0123456789abcdef0123456789abcdef';
const ID = (c: string) => c.repeat(22).slice(0, 22);
const PL = (name: string, c: string, owner: string | null = 'me'): SpotifyPlaylist => ({ name, uri: `spotify:playlist:${ID(c)}`, owner });

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Spotify links and playlist names', () => {
  it.each([
    ['https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'],
    ['https://open.spotify.com/intl-de/album/4aawyAB9vmqN3uQ7FjRGTy', 'spotify:album:4aawyAB9vmqN3uQ7FjRGTy'],
    ['spotify:track:11dFghVXANMlKmJXsNCbNl', 'spotify:track:11dFghVXANMlKmJXsNCbNl'],
    ['<https://open.spotify.com/artist/0OdUWJ0sBjDrqHygGUXeCF>', 'spotify:artist:0OdUWJ0sBjDrqHygGUXeCF'],
  ])('reads %s', (input, uri) => expect(parseSpotifyLink(input)).toBe(uri));

  it.each([
    'http://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com.evil.example/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://user:pw@open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    'https://open.spotify.com/user/someone',
    'spotify:playlist:short',
    'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M" & do shell script "x',
    'study mix',
  ])('refuses %s', (input) => expect(parseSpotifyLink(input)).toBeNull());

  it('normalizes how people say a playlist name', () => {
    expect(normalizePlaylistName('my Study Mix playlist on Spotify')).toBe('study mix');
    expect(normalizePlaylistName('“Late Night Lofi”')).toBe('late night lofi');
  });

  it('exact, then prefix, then all words; several → at most 5 choices', () => {
    const lib = [PL('Study Mix', 'a'), PL('Study Mix (old)', 'b'), PL('Gym', 'c'), PL('Late Night Lofi', 'd'), PL('Lofi for Late Nights', 'e')];
    expect(matchPlaylist('my study mix', lib)).toEqual({ kind: 'one', playlist: lib[0] });
    expect(matchPlaylist('gy', lib)).toEqual({ kind: 'one', playlist: lib[2] });
    expect(matchPlaylist('lofi late', lib)).toMatchObject({ kind: 'many', choices: [lib[3], lib[4]] });
    expect(matchPlaylist('jazz', lib)).toEqual({ kind: 'none' });
    const lots = Array.from({ length: 8 }, (_, i) => PL(`Focus ${i}`, String.fromCharCode(102 + i)));
    const m = matchPlaylist('focus', lots);
    expect(m.kind === 'many' && m.choices.length).toBe(5);
  });
});

/** Simulates the browser: follows the authorize URL's redirect_uri with a code. */
function browser(mutate?: (redirect: URL) => void) {
  const opened: string[] = [];
  const openExternal = async (url: string) => {
    opened.push(url);
    const auth = new URL(url);
    const redirect = new URL(auth.searchParams.get('redirect_uri')!);
    redirect.searchParams.set('code', 'auth-code');
    redirect.searchParams.set('state', auth.searchParams.get('state')!);
    mutate?.(redirect);
    setTimeout(() => void globalThis.fetch(redirect).catch(() => undefined), 5);
  };
  return { opened, openExternal };
}

function fakeSpotifyAccounts(opts: { refreshError?: string; newRefresh?: boolean } = {}) {
  const requests: URLSearchParams[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe('https://accounts.spotify.com/api/token');
    const body = init!.body as URLSearchParams;
    requests.push(body);
    if (body.get('grant_type') === 'refresh_token') {
      if (opts.refreshError) return json({ error: opts.refreshError }, 400);
      return json({ access_token: 'access-2', expires_in: 3600, ...(opts.newRefresh ? { refresh_token: 'refresh-2' } : {}) });
    }
    return json({ access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1', scope: SPOTIFY_SCOPES.join(' ') });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

describe('SpotifyAuth (PKCE, loopback)', () => {
  it('validates the Client ID and keeps it only in the secret store', () => {
    const store = new MemorySecretStore();
    const auth = new SpotifyAuth(store, { fetch: vi.fn() as never, openExternal: vi.fn(), now: () => 0 });
    expect(() => auth.setClientId('not-an-id')).toThrow(/32 letters/);
    auth.setClientId(CLIENT_ID.toUpperCase());
    expect(store.get('spotify-client-id')).toBe(CLIENT_ID);
    expect(auth.status()).toEqual({ clientConfigured: true, connected: false });
  });

  it('signs in with S256 PKCE, state and a 127.0.0.1 /callback redirect; no client secret anywhere', async () => {
    const store = new MemorySecretStore();
    const accounts = fakeSpotifyAccounts();
    const b = browser();
    const auth = new SpotifyAuth(store, { fetch: accounts.fetch, openExternal: b.openExternal, now: () => 1_000, port: 0 });
    auth.setClientId(CLIENT_ID);
    await auth.connect();

    const url = new URL(b.opened[0]!);
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(url.searchParams.get('scope')).toBe('playlist-read-private playlist-read-collaborative');
    const exchange = accounts.requests[0]!;
    expect(Object.fromEntries(exchange)).toMatchObject({ grant_type: 'authorization_code', code: 'auth-code', client_id: CLIENT_ID, redirect_uri: url.searchParams.get('redirect_uri') });
    expect(exchange.get('code_verifier')!.length).toBeGreaterThanOrEqual(43);
    expect(exchange.has('client_secret')).toBe(false);
    expect(auth.status()).toEqual({ clientConfigured: true, connected: true });
    expect(await auth.accessToken()).toBe('access-1');
  });

  it('uses the fixed redirect the dashboard accepts (a port-less loopback URI is refused there)', async () => {
    expect(SPOTIFY_REDIRECT_URI).toMatch(/^http:\/\/127\.0\.0\.1:\d{4,5}\/callback$/);
    const b = browser();
    const auth = new SpotifyAuth(new MemorySecretStore(), { fetch: fakeSpotifyAccounts().fetch, openExternal: b.openExternal, now: () => 0 });
    auth.setClientId(CLIENT_ID);
    await auth.connect();
    expect(new URL(b.opened[0]!).searchParams.get('redirect_uri')).toBe(SPOTIFY_REDIRECT_URI);
  });

  it('says so when another app holds the port', async () => {
    const { createServer } = await import('node:http');
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const port = (blocker.address() as { port: number }).port;
    const auth = new SpotifyAuth(new MemorySecretStore(), { fetch: vi.fn() as never, openExternal: vi.fn(), now: () => 0, port });
    auth.setClientId(CLIENT_ID);
    await expect(auth.connect()).rejects.toThrow(new RegExp(`Another app is using port ${port}`));
    expect(auth.connecting).toBe(false);
    blocker.close();
  });

  it('rejects a redirect with the wrong state and stores nothing', async () => {
    const store = new MemorySecretStore();
    const b = browser((r) => r.searchParams.set('state', 'forged'));
    const auth = new SpotifyAuth(store, { fetch: fakeSpotifyAccounts().fetch, openExternal: b.openExternal, now: () => 0, port: 0 });
    auth.setClientId(CLIENT_ID);
    await expect(auth.connect()).rejects.toThrow(/state mismatch/);
    expect(store.get('spotify-tokens')).toBeNull();
  });

  it('refreshes an expired token, keeping the old refresh token when none comes back; invalid_grant signs out', async () => {
    let now = 0;
    const store = new MemorySecretStore();
    const accounts = fakeSpotifyAccounts();
    const auth = new SpotifyAuth(store, { fetch: accounts.fetch, openExternal: browser().openExternal, now: () => now, port: 0 });
    auth.setClientId(CLIENT_ID);
    await auth.connect();
    now = 3_600_000;
    expect(await auth.accessToken()).toBe('access-2');
    const refresh = accounts.requests.at(-1)!;
    expect(Object.fromEntries(refresh)).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: CLIENT_ID });
    expect(JSON.parse(store.get('spotify-tokens')!).refreshToken).toBe('refresh-1');

    const bad = new SpotifyAuth(store, { fetch: fakeSpotifyAccounts({ refreshError: 'invalid_grant' }).fetch, openExternal: vi.fn(), now: () => 99_999_999 });
    await expect(bad.accessToken()).rejects.toThrow(/expired or was revoked/);
    expect(bad.status().connected).toBe(false);
  });

  it('a different Client ID drops the old sign-in', async () => {
    const store = new MemorySecretStore();
    const auth = new SpotifyAuth(store, { fetch: fakeSpotifyAccounts().fetch, openExternal: browser().openExternal, now: () => 0, port: 0 });
    auth.setClientId(CLIENT_ID);
    await auth.connect();
    auth.setClientId(CLIENT_ID);
    expect(auth.status().connected).toBe(true);
    auth.setClientId('f'.repeat(32));
    expect(auth.status().connected).toBe(false);
  });
});

/** A signed-in SpotifyAuth stand-in and a fake Web API. */
function library(opts: { live?: boolean; pages?: unknown[]; search?: unknown; status?: number[] } = {}) {
  const calls: string[] = [];
  const statuses = [...(opts.status ?? [])];
  const pages = [...(opts.pages ?? [])];
  const fetch = vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    const forced = statuses.shift();
    if (forced) return json({ error: { status: forced } }, forced);
    if (u.includes('/me/playlists')) return json(pages.shift() ?? { items: [], next: null });
    if (u.includes('/search')) return json(opts.search ?? { playlists: { items: [] } });
    return json({}, 404);
  }) as unknown as typeof globalThis.fetch;
  const tokens: boolean[] = [];
  const auth = { accessToken: vi.fn(async (force?: boolean) => (tokens.push(Boolean(force)), force ? 'fresh' : 'tok')) };
  const lib = new SpotifyLibrary(auth as unknown as SpotifyAuth, fetch, () => opts.live ?? true);
  return { lib, calls, tokens };
}
const item = (name: string, c: string, owner = 'Me') => ({ name, uri: `spotify:playlist:${ID(c)}`, owner: { display_name: owner } });

describe('SpotifyLibrary: finding a playlist', () => {
  it('a pasted link needs no account and no request', async () => {
    const { lib, calls } = library({ live: false });
    expect(await lib.find('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toMatchObject({ kind: 'media', uri: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M', source: 'link' });
    expect(calls).toEqual([]);
  });

  it('demo mode makes no request for a name', async () => {
    const { lib, calls } = library({ live: false });
    expect(await lib.find('study mix')).toMatchObject({ kind: 'none', reason: expect.stringMatching(/live mode/) });
    expect(calls).toEqual([]);
  });

  it('your playlists first, across pages, skipping null entries; only Spotify\'s own next links are followed', async () => {
    const { lib, calls } = library({
      pages: [
        { items: [item('Gym', 'a'), null], next: 'https://api.spotify.com/v1/me/playlists?offset=50&limit=50' },
        { items: [item('Study Mix', 'b')], next: 'https://evil.example/steal' },
      ],
    });
    expect(await lib.find('my study mix playlist')).toEqual({ kind: 'media', name: 'Study Mix', uri: `spotify:playlist:${ID('b')}`, owner: 'Me', source: 'library' });
    expect(calls).toEqual(['https://api.spotify.com/v1/me/playlists?limit=50', 'https://api.spotify.com/v1/me/playlists?offset=50&limit=50']);
    // Cached for the next request.
    await lib.find('gym');
    expect(calls).toHaveLength(2);
  });

  it('several of yours match → a question', async () => {
    const { lib } = library({ pages: [{ items: [item('Lofi Morning', 'a'), item('Lofi Night', 'b')], next: null }] });
    expect(await lib.find('lofi')).toEqual({ kind: 'many', choices: ['Lofi Morning', 'Lofi Night'] });
  });

  it('none of yours → a public search (limit within the 2026 cap of 10), preferring a close name', async () => {
    const { lib, calls } = library({ search: { playlists: { items: [null, item('Jazz Classics', 'c', 'Someone'), item('Jazz Vibes', 'd', 'Spotify')] } } });
    expect(await lib.find('jazz vibes')).toEqual({ kind: 'media', name: 'Jazz Vibes', uri: `spotify:playlist:${ID('d')}`, owner: 'Spotify', source: 'search' });
    const search = new URL(calls[1]!);
    expect(search.pathname).toBe('/v1/search');
    expect(search.searchParams.get('type')).toBe('playlist');
    expect(Number(search.searchParams.get('limit'))).toBeLessThanOrEqual(10);
  });

  it('nothing anywhere → says so', async () => {
    const { lib } = library();
    expect(await lib.find('zzz')).toMatchObject({ kind: 'none', reason: expect.stringMatching(/couldn't find a Spotify playlist/) });
  });

  it('a 401 refreshes the token once; a 403 explains Development Mode', async () => {
    const a = library({ status: [401], pages: [{ items: [item('Gym', 'a')], next: null }] });
    expect(await a.lib.find('gym')).toMatchObject({ kind: 'media', name: 'Gym' });
    expect(a.tokens).toEqual([false, true]);
    const b = library({ status: [403] });
    expect(await b.lib.find('gym')).toMatchObject({ kind: 'none', reason: expect.stringMatching(/User Management.*Premium/) });
  });
});

describe('playing in the Spotify app', () => {
  const SPOTIFY = { name: 'Spotify', aliases: [], bundleId: SPOTIFY_BUNDLE_ID, path: '/Applications/Spotify.app' };
  function make(opts: { run?: Partial<ScriptRun>; installed?: boolean; dryRun?: boolean } = {}) {
    const osascript = vi.fn(async (_args: string[], _ms: number): Promise<ScriptRun> => ({ exitCode: 0, stdout: 'playing\n', stderr: '', timedOut: false, ...opts.run }));
    const exec = new DesktopExecutor(
      {
        platform: 'darwin',
        openExternal: vi.fn(),
        execFile: vi.fn(),
        apps: async () => (opts.installed === false ? FAKE_APPS : [...FAKE_APPS, SPOTIFY]),
        defaultBrowserName: () => 'Safari',
        osascript,
      },
      { dryRun: opts.dryRun ?? false },
    );
    return { exec, osascript };
  }
  const URI = `spotify:playlist:${ID('a')}`;

  it('runs the fixed script with the URI only as an argument, and reports what Spotify reports', async () => {
    const { exec, osascript } = make();
    expect(await exec.execute({ tool: 'play_spotify', uri: URI, name: 'Study Mix' })).toEqual({ ok: true, detail: 'Playing Study Mix on Spotify', dryRun: false });
    const args = osascript.mock.calls[0]![0];
    expect(args.at(-1)).toBe(URI);
    const script = args.slice(0, -1).filter((a) => a !== '-e');
    expect(script).toEqual(SPOTIFY_PLAY_SCRIPT);
    expect(script.join('\n')).not.toContain(URI);
    expect(script.join('\n')).not.toMatch(/do shell script/);
  });

  it('refuses anything that is not a Spotify URI before running anything', async () => {
    const { exec, osascript } = make();
    for (const uri of ['spotify:playlist:x" & do shell script "rm', 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', 'spotify:user:abc']) {
      expect(DesktopRequest.safeParse({ tool: 'play_spotify', uri, name: 'x' }).success).toBe(false);
      expect(await exec.execute({ tool: 'play_spotify', uri, name: 'x' })).toMatchObject({ ok: false });
    }
    expect(osascript).not.toHaveBeenCalled();
  });

  it('paused afterwards is not reported as playing', async () => {
    const { exec } = make({ run: { stdout: 'paused\n' } });
    expect(await exec.execute({ tool: 'play_spotify', uri: URI, name: 'Study Mix' })).toMatchObject({ ok: false, error: expect.stringMatching(/reports it is paused/) });
  });

  it('macOS Automation denied → says where to allow it', async () => {
    const { exec } = make({ run: { exitCode: 1, stdout: '', stderr: 'execution error: Not authorized to send Apple events to Spotify. (-1743)' } });
    expect(await exec.execute({ tool: 'play_spotify', uri: URI, name: 'Study Mix' })).toMatchObject({ ok: false, error: expect.stringMatching(/Automation → Somi → Spotify/) });
  });

  it('Spotify not installed, or a dry run: nothing runs', async () => {
    const a = make({ installed: false });
    expect(await a.exec.execute({ tool: 'play_spotify', uri: URI, name: 'Study Mix' })).toMatchObject({ ok: false, error: expect.stringMatching(/isn't installed/) });
    expect(await a.exec.resolve({ role: 'spotify', name: 'study mix' })).toMatchObject({ kind: 'none', reason: expect.stringMatching(/isn't installed/) });
    const b = make({ dryRun: true });
    expect(await b.exec.execute({ tool: 'play_spotify', uri: URI, name: 'Study Mix' })).toEqual({ ok: true, detail: 'Would play Study Mix on Spotify', dryRun: true });
    expect(a.osascript).not.toHaveBeenCalled();
    expect(b.osascript).not.toHaveBeenCalled();
  });
});
