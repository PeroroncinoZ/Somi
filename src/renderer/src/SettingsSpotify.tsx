/**
 * Settings → Spotify (D-065). Somi finds playlists with your own Spotify
 * developer app (PKCE sign-in in your browser) and plays them in the Spotify
 * app. This window sees only whether a Client ID and a sign-in are stored.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';
import { SPOTIFY_REDIRECT_URI, SpotifyClientId } from '../../shared/spotify';

export function SpotifySection({ state }: { state: AppState }) {
  const s = state.shell.spotify;
  const live = state.shell.effectiveMode === 'live';
  const [clientId, setClientId] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    setBusy(true);
    setMsg(null);
    const res = await fn();
    setBusy(false);
    setMsg(res.ok ? done : (res.error ?? 'Something went wrong.'));
  }

  const status = !s.appInstalled
    ? 'The Spotify app is not installed on this Mac.'
    : s.connected
      ? live
        ? 'Live: connected. Ask "play <playlist name>".'
        : 'Connected, but Somi is in demo mode: names are looked up in live mode only. Spotify links still play.'
      : s.clientConfigured
        ? 'Unconfigured: Client ID saved, not signed in yet.'
        : 'Unconfigured. Spotify links still play; playlist names need the steps below.';

  return (
    <section data-testid="spotify-settings">
      <h2>Spotify</h2>
      <p className="muted">
        Ask &ldquo;play my study mix&rdquo; and Somi finds the playlist (yours first, then public ones) and starts it in the Spotify app. Somi only reads your playlist names; it
        can&apos;t change your library. The first time, macOS asks whether Somi may control Spotify.
      </p>
      <div className={`alert ${s.connected && live ? 'ok-box' : 'warn'}`} data-testid="spotify-status">
        {status}
      </div>
      {s.error && <div className="alert warn">{s.error}</div>}

      {!s.connected && (
        <ol className="muted setup-steps">
          <li>
            Open <strong>developer.spotify.com/dashboard</strong>, sign in, and choose <strong>Create app</strong>. Spotify requires the app&apos;s owner to have Premium.
          </li>
          <li>
            Any name and description. Redirect URI: <code>{SPOTIFY_REDIRECT_URI}</code> (exactly, then click Add). Under &ldquo;Which API&rdquo;, tick <strong>Web API</strong>. Save.
          </li>
          <li>In the app&apos;s Settings, copy the <strong>Client ID</strong> (not the secret) and paste it here.</li>
          <li>If you sign in with a different Spotify account than the app owner, add it under User Management.</li>
        </ol>
      )}

      {!s.clientConfigured ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = SpotifyClientId.safeParse(clientId);
            if (!parsed.success) return setMsg(parsed.error.issues[0]?.message ?? 'Not a Spotify Client ID.');
            void run(() => window.somi.setSpotifyClient(parsed.data), 'Client ID saved. Now connect.').then(() => setClientId(''));
          }}
        >
          <input
            data-testid="spotify-client-id"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="Client ID (32 characters)"
            spellCheck={false}
            autoComplete="off"
            maxLength={64}
          />
          <button type="submit" disabled={busy || clientId.trim().length === 0}>
            Save
          </button>
        </form>
      ) : (
        <div className="row">
          {!s.connected && (
            <button type="button" disabled={busy || s.connecting || !live} onClick={() => void run(() => window.somi.connectSpotify(), 'Connected to Spotify.')} data-testid="spotify-connect">
              {s.connecting ? 'Waiting for your browser…' : 'Connect Spotify'}
            </button>
          )}
          {s.connected && (
            <button type="button" disabled={busy} onClick={() => void run(() => window.somi.disconnectSpotify(false), 'Signed out of Spotify on this Mac. To remove access fully, see spotify.com/account/apps.')}>
              Disconnect
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void run(() => window.somi.disconnectSpotify(true), 'Spotify Client ID and sign-in removed.')} data-testid="spotify-forget">
            Remove Client ID
          </button>
        </div>
      )}
      {s.clientConfigured && !s.connected && !live && <p className="muted">Switch to live mode (Settings → Mode) and relaunch to connect.</p>}
      {msg && (
        <p className="muted" role="status">
          {msg}
        </p>
      )}
    </section>
  );
}
