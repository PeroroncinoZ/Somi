import { describe, expect, it, vi } from 'vitest';
import { GoogleAuth, GOOGLE_SCOPES, SCOPE_GMAIL_SEND, SCOPE_SHEETS, hasRequiredScopes } from '../../src/main/google/oauth';
import { MemorySecretStore, SafeStorageSecretStore } from '../../src/main/secret-store';
import { tempDir } from '../helpers';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CLIENT = { installed: { client_id: '1234-abc.apps.googleusercontent.com', client_secret: 'desktop-secret' } };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Fake Google: token + userinfo endpoints; records every request. */
function fakeGoogle(opts: { scope?: string; refreshError?: string } = {}) {
  const requests: { url: string; body: URLSearchParams | null }[] = [];
  const fetch: typeof globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body instanceof URLSearchParams ? init.body : null;
    requests.push({ url: u, body });
    if (u.includes('/token')) {
      if (body?.get('grant_type') === 'refresh_token') {
        if (opts.refreshError) return json({ error: opts.refreshError }, 400);
        return json({ access_token: 'access-2', expires_in: 3600 });
      }
      return json({ access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1', scope: opts.scope ?? `openid email ${SCOPE_SHEETS} ${SCOPE_GMAIL_SEND}` });
    }
    if (u.includes('userinfo')) return json({ email: 'me@example.com', email_verified: true });
    if (u.includes('/revoke')) return json({});
    return json({}, 404);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

/** Simulates the browser: follows the auth URL's redirect_uri with a code. */
function browser(mutate?: (redirect: URL, auth: URL) => void) {
  const opened: string[] = [];
  const openExternal = async (url: string) => {
    opened.push(url);
    const auth = new URL(url);
    const redirect = new URL(auth.searchParams.get('redirect_uri')!);
    redirect.searchParams.set('code', 'auth-code');
    redirect.searchParams.set('state', auth.searchParams.get('state')!);
    mutate?.(redirect, auth);
    setTimeout(() => void globalThis.fetch(redirect).catch(() => undefined), 5);
  };
  return { opened, openExternal };
}

describe('GoogleAuth (desktop loopback + PKCE)', () => {
  it('rejects non-Desktop client files', () => {
    const auth = new GoogleAuth(new MemorySecretStore(), { fetch: vi.fn() as never, openExternal: vi.fn(), now: () => 0 });
    expect(() => auth.importClient({ web: { client_id: 'x.apps.googleusercontent.com' } })).toThrow(/Desktop app/);
    expect(() => auth.importClient({ installed: { client_id: 'not-a-client' } })).toThrow();
    expect(auth.status().clientConfigured).toBe(false);
  });

  it('runs the consent flow with S256 PKCE and state, stores tokens only in the secret store', async () => {
    const store = new MemorySecretStore();
    const g = fakeGoogle();
    const b = browser();
    const auth = new GoogleAuth(store, { fetch: g.fetch, openExternal: b.openExternal, now: () => 1_000 });
    auth.importClient(CLIENT);
    const res = await auth.connect();
    expect(res).toEqual({ email: 'me@example.com', scopesOk: true });

    const authUrl = new URL(b.opened[0]!);
    expect(authUrl.origin + authUrl.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(authUrl.searchParams.get('scope')!.split(' ')).toEqual(GOOGLE_SCOPES);
    expect(authUrl.searchParams.get('scope')).not.toMatch(/calendar|gmail\.readonly|mail\.google\.com/);

    const exchange = g.requests.find((r) => r.body?.get('grant_type') === 'authorization_code')!;
    expect(exchange.url).toBe('https://oauth2.googleapis.com/token');
    expect(exchange.body!.get('code')).toBe('auth-code');
    expect(exchange.body!.get('code_verifier')!.length).toBeGreaterThanOrEqual(43);
    expect(exchange.body!.get('redirect_uri')).toBe(authUrl.searchParams.get('redirect_uri'));

    expect(auth.status()).toEqual({ clientConfigured: true, connected: true, email: 'me@example.com', scopesOk: true });
    expect(store.get('google-tokens')).toContain('refresh-1');
  });

  it('rejects a redirect with the wrong state (CSRF)', async () => {
    const g = fakeGoogle();
    const b = browser((redirect) => redirect.searchParams.set('state', 'forged'));
    const auth = new GoogleAuth(new MemorySecretStore(), { fetch: g.fetch, openExternal: b.openExternal, now: () => 0 });
    auth.importClient(CLIENT);
    await expect(auth.connect()).rejects.toThrow(/state mismatch/);
    expect(g.requests.some((r) => r.url.includes('/token'))).toBe(false);
    expect(auth.status().connected).toBe(false);
  });

  it('reports a consent that omitted Sheets or Gmail-send', async () => {
    const g = fakeGoogle({ scope: `openid email ${SCOPE_SHEETS}` });
    const auth = new GoogleAuth(new MemorySecretStore(), { fetch: g.fetch, openExternal: browser().openExternal, now: () => 0 });
    auth.importClient(CLIENT);
    expect((await auth.connect()).scopesOk).toBe(false);
    expect(hasRequiredScopes(`openid ${SCOPE_GMAIL_SEND}`)).toBe(false);
  });

  it('refreshes near expiry and disconnects locally on invalid_grant', async () => {
    let now = 0;
    const store = new MemorySecretStore();
    const ok = fakeGoogle();
    const auth = new GoogleAuth(store, { fetch: ok.fetch, openExternal: browser().openExternal, now: () => now });
    auth.importClient(CLIENT);
    await auth.connect();
    expect(await auth.accessToken()).toBe('access-1');
    now = 3_600_000;
    expect(await auth.accessToken()).toBe('access-2');

    const expired = fakeGoogle({ refreshError: 'invalid_grant' });
    const auth2 = new GoogleAuth(store, { fetch: expired.fetch, openExternal: vi.fn(), now: () => 10 * 3_600_000 });
    await expect(auth2.accessToken()).rejects.toThrow(/expired or was revoked/);
    expect(auth2.status().connected).toBe(false);
  });

  it('disconnect revokes at Google and deletes local tokens', async () => {
    const store = new MemorySecretStore();
    const g = fakeGoogle();
    const auth = new GoogleAuth(store, { fetch: g.fetch, openExternal: browser().openExternal, now: () => 0 });
    auth.importClient(CLIENT);
    await auth.connect();
    expect(await auth.disconnect()).toEqual({ revoked: true });
    const revoke = g.requests.find((r) => r.url === 'https://oauth2.googleapis.com/revoke')!;
    expect(revoke.body!.get('token')).toBe('refresh-1');
    expect(store.get('google-tokens')).toBeNull();
  });
});

describe('SafeStorageSecretStore', () => {
  const fakeSafe = (available: boolean) => ({
    isEncryptionAvailable: () => available,
    encryptString: (s: string) => Buffer.from(s.split('').reverse().join('') + '#enc'),
    decryptString: (b: Buffer) => b.toString().replace(/#enc$/, '').split('').reverse().join(''),
  });

  it('writes only ciphertext with 0600 permissions', () => {
    const { dir, cleanup } = tempDir();
    try {
      const store = new SafeStorageSecretStore(dir, fakeSafe(true));
      store.set('google-tokens', '{"refreshToken":"secret-value"}');
      const raw = readFileSync(join(dir, 'google-tokens.enc'), 'utf8');
      expect(raw).not.toContain('secret-value');
      expect(store.get('google-tokens')).toBe('{"refreshToken":"secret-value"}');
      expect(statSync(join(dir, 'google-tokens.enc')).mode & 0o777).toBe(0o600);
    } finally {
      cleanup();
    }
  });

  it('refuses to store anything when OS encryption is unavailable (no plaintext fallback)', () => {
    const { dir, cleanup } = tempDir();
    try {
      const store = new SafeStorageSecretStore(dir, fakeSafe(false));
      expect(store.available).toBe(false);
      expect(() => store.set('google-tokens', 'x')).toThrow(/will not store credentials in plaintext/);
    } finally {
      cleanup();
    }
  });
});
