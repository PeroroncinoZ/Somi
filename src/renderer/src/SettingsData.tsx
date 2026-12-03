/**
 * Settings → Setup and data (M7): the setup checklist, launch at login,
 * disconnect and key removal, diagnostics export, and deleting everything.
 * Destructive steps are confirmed by main in a native dialog.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';

export function DataSection({ state }: { state: AppState }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = state.shell.app;

  async function run(action: () => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>, done: (value: unknown) => string | null) {
    setBusy(true);
    setMsg(null);
    const res = await action();
    setBusy(false);
    setMsg(res.ok ? done(res.value) : res.error);
  }

  return (
    <section data-testid="data-settings">
      <h2>Setup and data</h2>
      <p className="muted">
        {a.packaged ? `Installed Somi ${a.version}.` : `Development build ${a.version} (data in "Somi Dev", separate from the installed app).`}{' '}
        {a.packaged ? (a.artInstalled ? 'Character art: installed.' : 'Character art: not installed (run npm run install-art, then relaunch). The plain portrait is used meanwhile.') : ''}
      </p>
      <div className="data-controls">
        <button type="button" onClick={() => void window.somi.openSetup()} data-testid="open-setup">
          Open setup checklist
        </button>
      </div>
      <label className="row-status">
        <input
          type="checkbox"
          checked={a.launchAtLogin}
          disabled={!a.loginItemSupported || busy}
          onChange={(e) => void run(() => window.somi.setLaunchAtLogin(e.target.checked), () => null)}
          data-testid="launch-at-login"
        />{' '}
        Open Somi when I log in
      </label>
      {a.loginItemNote ? <p className="muted">{a.loginItemNote}</p> : null}
      <div className="data-controls">
        <button type="button" disabled={busy || !state.shell.google.connected} onClick={() => void run(() => window.somi.disconnectGoogle(), () => 'Google disconnected.')}>
          Disconnect Google
        </button>
        <button type="button" disabled={busy || !state.shell.model.configured} onClick={() => void run(() => window.somi.clearModelKey(), () => 'Claude key removed.')}>
          Remove Claude key
        </button>
        <button type="button" disabled={busy || !state.shell.voice.keyConfigured} onClick={() => void run(() => window.somi.clearVoiceKey(), () => 'ElevenLabs key removed.')}>
          Remove ElevenLabs key
        </button>
      </div>
      <div className="data-controls">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => window.somi.exportDiagnostics(), (v) => ((v as { saved: boolean }).saved ? 'Diagnostics saved. Read diagnostics.json before sharing it.' : null))}
          data-testid="export-diagnostics"
        >
          Export diagnostics
        </button>
        <button type="button" className="danger" disabled={busy} onClick={() => void run(() => window.somi.deleteAllData(), () => null)} data-testid="delete-all">
          Delete all Somi data…
        </button>
      </div>
      <p className="muted">
        Diagnostics hold versions, connection states, task states and recent errors, with keys, tokens, email addresses, phone numbers, sheet IDs, links, chat text and agent results removed.
        Deleting all data asks first, then removes chat, tasks, settings and stored credentials and restarts Somi. Calendar events, sheet rows, emails and iMessages Somi already sent are not undone.
      </p>
      {msg ? (
        <p className="muted" role="status">
          {msg}
        </p>
      ) : null}
    </section>
  );
}
