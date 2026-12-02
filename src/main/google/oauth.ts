/**
 * Google OAuth for an installed (Desktop) app: system browser + loopback
 * redirect on 127.0.0.1 + PKCE (S256) + state. Verified against
 * https://developers.google.com/identity/protocols/oauth2/native-app
 * (2026-11-28). Tokens are kept only in the SecretStore and only in main.
 */
import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { SecretStore } from '../secret-store';

export const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

export const SCOPE_SHEETS = 'https://www.googleapis.com/auth/spreadsheets';
export const SCOPE_GMAIL_SEND = 'https://www.googleapis.com/auth/gmail.send';
/** Least privilege for the Muse bridge: identify the account, edit sheets, send mail (no mail reading). */
export const GOOGLE_SCOPES = ['openid', 'email', SCOPE_SHEETS, SCOPE_GMAIL_SEND];

/** The JSON file Google Cloud Console offers for a "Desktop app" OAuth client. */
export const DesktopClientFile = z.object({
  installed: z.object({
    client_id: z.string().regex(/^[\w.-]+\.apps\.googleusercontent\.com$/, 'not a Google OAuth client ID'),
    client_secret: z.string().min(1).optional(),
  }),
});

const StoredClient = z.object({ clientId: z.string(), clientSecret: z.string().optional() });
type StoredClient = z.infer<typeof StoredClient>;

const StoredTokens = z.object({
  refreshToken: z.string().min(1),
  accessToken: z.string().nullable(),
  expiresAt: z.number(),
  scope: z.string(),
  email: z.string().nullable(),
});
type StoredTokens = z.infer<typeof StoredTokens>;

const TokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

export class GoogleAuthError extends Error {
  constructor(
    readonly code: 'not_configured' | 'not_connected' | 'auth' | 'network' | 'cancelled' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

export interface OAuthDeps {
  fetch: typeof fetch;
  openExternal(url: string): Promise<void>;
  now(): number;
  randomBytes?(n: number): Buffer;
  /** How long to wait for the browser redirect. */
  authTimeoutMs?: number;
}

export interface AuthStatus {
  clientConfigured: boolean;
  connected: boolean;
  email: string | null;
  scopesOk: boolean;
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export class GoogleAuth {
  private pendingServer: Server | null = null;
  private pendingReject: ((e: Error) => void) | null = null;
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly store: SecretStore,
    private readonly deps: OAuthDeps,
  ) {}

  get connecting(): boolean {
    return this.pendingServer !== null;
  }

  /** Validates and stores a Desktop OAuth client JSON (never logged or shown). */
  importClient(json: unknown): { clientIdHint: string } {
    const parsed = DesktopClientFile.safeParse(json);
    if (!parsed.success) {
      throw new GoogleAuthError(
        'invalid',
        'That file is not a Google "Desktop app" OAuth client. In Google Cloud Console create an OAuth client of type Desktop app and download its JSON.',
      );
    }
    const client: StoredClient = { clientId: parsed.data.installed.client_id, clientSecret: parsed.data.installed.client_secret };
    this.store.set('google-oauth-client', JSON.stringify(client));
    // A different client invalidates existing tokens.
    this.store.delete('google-tokens');
    return { clientIdHint: `${client.clientId.slice(0, 8)}…` };
  }

  status(): AuthStatus {
    const client = this.client();
    const tokens = this.tokens();
    return {
      clientConfigured: client !== null,
      connected: client !== null && tokens !== null,
      email: tokens?.email ?? null,
      scopesOk: tokens ? hasRequiredScopes(tokens.scope) : false,
    };
  }

  /** Runs the browser consent flow and stores tokens. Resolves with the account email. */
  async connect(): Promise<{ email: string | null; scopesOk: boolean }> {
    const client = this.client();
    if (!client) throw new GoogleAuthError('not_configured', 'Import your Google OAuth client file first.');
    if (this.pendingServer) throw new GoogleAuthError('invalid', 'A Google sign-in is already in progress in your browser.');

    const random = this.deps.randomBytes ?? nodeRandomBytes;
    const verifier = b64url(random(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const state = b64url(random(24));

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      let redirectUri = '';
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== '/') {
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
        if (url.searchParams.get('state') !== state) {
          finish(false, 'Sign-in failed: state mismatch.', new GoogleAuthError('auth', 'OAuth state mismatch; sign-in rejected.'));
          return;
        }
        const error = url.searchParams.get('error');
        if (error) {
          finish(false, 'Sign-in was not completed.', new GoogleAuthError(error === 'access_denied' ? 'cancelled' : 'auth', `Google sign-in returned: ${error}`));
          return;
        }
        if (!url.searchParams.get('code')) {
          finish(false, 'Sign-in failed: no authorization code.', new GoogleAuthError('auth', 'No authorization code in redirect.'));
          return;
        }
        finish(true, 'Somi is connected to Google.');
      });
      const timer = setTimeout(() => {
        cleanup();
        reject(new GoogleAuthError('cancelled', 'Google sign-in timed out.'));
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
      server.on('error', (e) => {
        cleanup();
        reject(new GoogleAuthError('network', `Could not start the local sign-in listener: ${e.message}`));
      });
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as AddressInfo).port;
        redirectUri = `http://127.0.0.1:${port}`;
        const params = new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: GOOGLE_SCOPES.join(' '),
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline',
          prompt: 'consent',
        });
        this.deps.openExternal(`${AUTH_ENDPOINT}?${params}`).catch((e: Error) => this.pendingReject?.(new GoogleAuthError('network', `Could not open the browser: ${e.message}`)));
      });
    });

    const body = new URLSearchParams({
      code,
      client_id: client.clientId,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (client.clientSecret) body.set('client_secret', client.clientSecret);
    const token = await this.tokenRequest(body);
    if (!token.refresh_token) throw new GoogleAuthError('auth', 'Google did not return a refresh token. Remove Somi at myaccount.google.com/permissions and connect again.');
    const scope = token.scope ?? '';
    const email = await this.fetchEmail(token.access_token);
    const tokens: StoredTokens = {
      refreshToken: token.refresh_token,
      accessToken: token.access_token,
      expiresAt: this.deps.now() + token.expires_in * 1000,
      scope,
      email,
    };
    this.store.set('google-tokens', JSON.stringify(tokens));
    return { email, scopesOk: hasRequiredScopes(scope) };
  }

  cancelConnect(): void {
    this.pendingReject?.(new GoogleAuthError('cancelled', 'Sign-in cancelled.'));
  }

  /** Returns a valid access token, refreshing when it is about to expire. */
  async accessToken(forceRefresh = false): Promise<string> {
    const tokens = this.tokens();
    const client = this.client();
    if (!client) throw new GoogleAuthError('not_configured', 'Google OAuth client is not configured.');
    if (!tokens) throw new GoogleAuthError('not_connected', 'Google is not connected.');
    if (!forceRefresh && tokens.accessToken && tokens.expiresAt - 60_000 > this.deps.now()) return tokens.accessToken;
    this.refreshing ??= (async () => {
      try {
        const body = new URLSearchParams({ client_id: client.clientId, grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
        if (client.clientSecret) body.set('client_secret', client.clientSecret);
        const token = await this.tokenRequest(body);
        const updated: StoredTokens = {
          ...tokens,
          accessToken: token.access_token,
          expiresAt: this.deps.now() + token.expires_in * 1000,
          scope: token.scope ?? tokens.scope,
          refreshToken: token.refresh_token ?? tokens.refreshToken,
        };
        this.store.set('google-tokens', JSON.stringify(updated));
        return token.access_token;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** Revokes the grant at Google (best effort) and deletes local tokens. */
  async disconnect(): Promise<{ revoked: boolean }> {
    const tokens = this.tokens();
    this.store.delete('google-tokens');
    if (!tokens) return { revoked: true };
    try {
      const res = await this.deps.fetch(REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokens.refreshToken }),
        signal: AbortSignal.timeout(15_000),
      });
      return { revoked: res.ok };
    } catch {
      return { revoked: false };
    }
  }

  // -------------------------------------------------------------------------

  private client(): StoredClient | null {
    const raw = this.store.get('google-oauth-client');
    if (!raw) return null;
    const parsed = StoredClient.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }

  private tokens(): StoredTokens | null {
    const raw = this.store.get('google-tokens');
    if (!raw) return null;
    const parsed = StoredTokens.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }

  private async tokenRequest(body: URLSearchParams): Promise<z.infer<typeof TokenResponse>> {
    let res: Response;
    try {
      res = await this.deps.fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new GoogleAuthError('network', `Could not reach Google: ${(e as Error).message}`);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (!res.ok) {
      if (json.error === 'invalid_grant') {
        // Expired or revoked (apps in Testing status: refresh tokens expire after 7 days).
        this.store.delete('google-tokens');
        throw new GoogleAuthError('auth', 'Google authorization expired or was revoked. Reconnect Google in Settings.');
      }
      throw new GoogleAuthError(res.status >= 500 ? 'network' : 'auth', `Google token request failed (${json.error ?? res.status}).`);
    }
    const parsed = TokenResponse.safeParse(json);
    if (!parsed.success) throw new GoogleAuthError('auth', 'Unexpected token response from Google.');
    return parsed.data;
  }

  private async fetchEmail(accessToken: string): Promise<string | null> {
    try {
      const res = await this.deps.fetch(USERINFO_ENDPOINT, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return null;
      const json = (await res.json()) as { email?: unknown; email_verified?: unknown };
      return typeof json.email === 'string' && json.email_verified !== false ? json.email : null;
    } catch {
      return null;
    }
  }
}

export function hasRequiredScopes(scope: string): boolean {
  const granted = new Set(scope.split(/\s+/));
  return granted.has(SCOPE_SHEETS) && granted.has(SCOPE_GMAIL_SEND);
}
