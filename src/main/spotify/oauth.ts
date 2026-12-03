/**
 * Spotify sign-in (D-065): Authorization Code with PKCE, system browser,
 * loopback redirect. Checked against Spotify's docs on 2026-12-03:
 * - tutorials/code-pkce-flow: GET https://accounts.spotify.com/authorize with
 *   client_id, response_type=code, redirect_uri, state, scope,
 *   code_challenge_method=S256, code_challenge; POST /api/token with
 *   grant_type=authorization_code, code, redirect_uri, client_id,
 *   code_verifier (no client secret).
 * - tutorials/refreshing-tokens: grant_type=refresh_token, refresh_token,
 *   client_id; keep the old refresh token when none is returned;
 *   invalid_grant when it expired or was revoked.
 * - concepts/redirect_uri: "localhost" is not allowed; loopback IP literals
 *   may use http. The docs also allow registering one without a port, but the
 *   dashboard rejects that as "not secure" (observed 2026-12-03), so Somi
 *   listens on a fixed port and the app registers SPOTIFY_REDIRECT_URI.
 * The Client ID and tokens live only in the SecretStore, only in main.
 */
import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { SecretStore } from '../secret-store';
import { SPOTIFY_REDIRECT_PORT, SpotifyClientId } from '../../shared/spotify';

export const SPOTIFY_AUTHORIZE = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN = 'https://accounts.spotify.com/api/token';
/** Read-only: list your playlists (including collaborative ones). Search needs no scope. */
export const SPOTIFY_SCOPES = ['playlist-read-private', 'playlist-read-collaborative'];

const CLIENT_KEY = 'spotify-client-id';
const TOKENS_KEY = 'spotify-tokens';

const StoredTokens = z.object({ refreshToken: z.string().min(1), accessToken: z.string().nullable(), expiresAt: z.number(), scope: z.string() });
type StoredTokens = z.infer<typeof StoredTokens>;

const TokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.number(), refresh_token: z.string().optional(), scope: z.string().optional() });

export class SpotifyAuthError extends Error {
  constructor(
    readonly code: 'not_configured' | 'not_connected' | 'auth' | 'network' | 'cancelled' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

export interface SpotifyOAuthDeps {
  fetch: typeof fetch;
  openExternal(url: string): Promise<void>;
  now(): number;
  randomBytes?(n: number): Buffer;
  authTimeoutMs?: number;
  /** Loopback port for the redirect; tests pass 0 (any free port). */
  port?: number;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export class SpotifyAuth {
  private pendingServer: Server | null = null;
  private pendingReject: ((e: Error) => void) | null = null;
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly store: SecretStore,
    private readonly deps: SpotifyOAuthDeps,
  ) {}

  get connecting(): boolean {
    return this.pendingServer !== null;
  }

  /** Stores the developer app's Client ID. A different one drops existing tokens. */
  setClientId(raw: string): void {
    const parsed = SpotifyClientId.safeParse(raw);
    if (!parsed.success) throw new SpotifyAuthError('invalid', parsed.error.issues[0]?.message ?? 'Not a Spotify Client ID.');
    const id = parsed.data.toLowerCase();
    if (this.clientId() !== id) this.store.delete(TOKENS_KEY);
    this.store.set(CLIENT_KEY, id);
  }

  status(): { clientConfigured: boolean; connected: boolean } {
    const client = this.clientId();
    return { clientConfigured: client !== null, connected: client !== null && this.tokens() !== null };
  }

  async connect(): Promise<void> {
    const clientId = this.clientId();
    if (!clientId) throw new SpotifyAuthError('not_configured', 'Enter your Spotify Client ID first.');
    if (this.pendingServer) throw new SpotifyAuthError('invalid', 'A Spotify sign-in is already open in your browser.');
    const random = this.deps.randomBytes ?? nodeRandomBytes;
    const verifier = b64url(random(48));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(random(24));

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      let redirectUri = '';
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const finish = (ok: boolean, text: string, err?: Error) => {
          res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(`<!doctype html><meta charset="utf-8"><title>Somi</title><body style="font-family:system-ui;padding:2rem"><h2>${text}</h2><p>You can close this tab and return to Somi.</p></body>`);
          cleanup();
          if (ok) resolve({ code: url.searchParams.get('code')!, redirectUri });
          else reject(err);
        };
        if (url.searchParams.get('state') !== state) return finish(false, 'Sign-in failed: state mismatch.', new SpotifyAuthError('auth', 'Spotify sign-in state mismatch; rejected.'));
        const error = url.searchParams.get('error');
        if (error) return finish(false, 'Sign-in was not completed.', new SpotifyAuthError(error === 'access_denied' ? 'cancelled' : 'auth', `Spotify sign-in returned: ${error}`));
        if (!url.searchParams.get('code')) return finish(false, 'Sign-in failed: no authorization code.', new SpotifyAuthError('auth', 'No authorization code in the redirect.'));
        finish(true, 'Somi is connected to Spotify.');
      });
      const timer = setTimeout(() => {
        cleanup();
        reject(new SpotifyAuthError('cancelled', 'Spotify sign-in timed out.'));
      }, this.deps.authTimeoutMs ?? 5 * 60_000);
      const cleanup = () => {
        clearTimeout(timer);
        server.close();
        this.pendingServer = null;
        this.pendingReject = null;
      };
      this.pendingServer = server;
      this.pendingReject = (e) => {
        cleanup();
        reject(e);
      };
      server.on('error', (e: NodeJS.ErrnoException) => {
        cleanup();
        const busy = e.code === 'EADDRINUSE';
        reject(new SpotifyAuthError('network', busy ? `Another app is using port ${port}, which Spotify sign-in needs. Quit it and try again.` : `Could not start the local sign-in listener: ${e.message}`));
      });
      const port = this.deps.port ?? SPOTIFY_REDIRECT_PORT;
      server.listen(port, '127.0.0.1', () => {
        redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
        const params = new URLSearchParams({
          client_id: clientId,
          response_type: 'code',
          redirect_uri: redirectUri,
          state,
          scope: SPOTIFY_SCOPES.join(' '),
          code_challenge_method: 'S256',
          code_challenge: challenge,
        });
        this.deps.openExternal(`${SPOTIFY_AUTHORIZE}?${params}`).catch((e: Error) => this.pendingReject?.(new SpotifyAuthError('network', `Could not open the browser: ${e.message}`)));
      });
    });

    const token = await this.tokenRequest(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }));
    if (!token.refresh_token) throw new SpotifyAuthError('auth', 'Spotify did not return a refresh token. Try connecting again.');
    const tokens: StoredTokens = { refreshToken: token.refresh_token, accessToken: token.access_token, expiresAt: this.deps.now() + token.expires_in * 1000, scope: token.scope ?? '' };
    this.store.set(TOKENS_KEY, JSON.stringify(tokens));
  }

  cancelConnect(): void {
    this.pendingReject?.(new SpotifyAuthError('cancelled', 'Sign-in cancelled.'));
  }

  /** A valid access token, refreshed when it is about to expire (Spotify's last 1 hour). */
  async accessToken(forceRefresh = false): Promise<string> {
    const clientId = this.clientId();
    if (!clientId) throw new SpotifyAuthError('not_configured', 'Spotify is not set up (Settings → Spotify).');
    const tokens = this.tokens();
    if (!tokens) throw new SpotifyAuthError('not_connected', 'Spotify is not connected (Settings → Spotify).');
    if (!forceRefresh && tokens.accessToken && tokens.expiresAt - 60_000 > this.deps.now()) return tokens.accessToken;
    this.refreshing ??= (async () => {
      try {
        const token = await this.tokenRequest(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: clientId }));
        const updated: StoredTokens = {
          refreshToken: token.refresh_token ?? tokens.refreshToken,
          accessToken: token.access_token,
          expiresAt: this.deps.now() + token.expires_in * 1000,
          scope: token.scope ?? tokens.scope,
        };
        this.store.set(TOKENS_KEY, JSON.stringify(updated));
        return token.access_token;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** Deletes local tokens. Spotify has no revoke endpoint: access is removed at spotify.com/account/apps. */
  disconnect(): void {
    this.store.delete(TOKENS_KEY);
  }

  /** Forgets the Client ID too. */
  forget(): void {
    this.store.delete(TOKENS_KEY);
    this.store.delete(CLIENT_KEY);
  }

  private clientId(): string | null {
    const raw = this.store.get(CLIENT_KEY);
    return raw && SpotifyClientId.safeParse(raw).success ? raw : null;
  }

  private tokens(): StoredTokens | null {
    const raw = this.store.get(TOKENS_KEY);
    if (!raw) return null;
    try {
      const parsed = StoredTokens.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async tokenRequest(body: URLSearchParams): Promise<z.infer<typeof TokenResponse>> {
    let res: Response;
    try {
      res = await this.deps.fetch(SPOTIFY_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      throw new SpotifyAuthError('network', `Could not reach Spotify: ${(e as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      if (json.error === 'invalid_grant') {
        this.store.delete(TOKENS_KEY);
        throw new SpotifyAuthError('auth', 'Spotify sign-in expired or was revoked. Connect Spotify again in Settings.');
      }
      if (json.error === 'invalid_client') throw new SpotifyAuthError('auth', 'Spotify rejected the Client ID. Check it in Settings → Spotify.');
      throw new SpotifyAuthError(res.status >= 500 ? 'network' : 'auth', `Spotify token request failed (${json.error ?? res.status}).`);
    }
    const parsed = TokenResponse.safeParse(json);
    if (!parsed.success) throw new SpotifyAuthError('auth', 'Unexpected token response from Spotify.');
    return parsed.data;
  }
}
