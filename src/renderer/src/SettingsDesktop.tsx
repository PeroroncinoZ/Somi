/**
 * Settings → Desktop (D-060): Somi opens any app installed on this Mac, and
 * private or normal browser windows. The app list is scanned by main and kept
 * in memory; this window only sees the count and the installed browsers.
 */
import { useEffect, useState } from 'react';
import type { AppState } from '../../shared/schemas';

interface AppsView {
  count: number;
  scannedAt: string | null;
  browsers: { name: string; privateWindows: boolean }[];
  defaultBrowser: string | null;
}

export function DesktopSection({ state }: { state: AppState }) {
  const preferred = state.snapshot?.preferences.preferredBrowser ?? null;
  const [view, setView] = useState<AppsView | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void window.somi.desktopApps().then((res) => {
      if (live && res.ok) setView(res.value as AppsView);
    });
    return () => {
      live = false;
    };
  }, []);

  async function refresh() {
    setBusy(true);
    setMsg(null);
    const res = await window.somi.refreshDesktopApps();
    setBusy(false);
    if (res.ok) {
      const v = res.value as AppsView;
      setView(v);
      setMsg(`Found ${v.count} apps.`);
    } else setMsg(res.error);
  }

  const chosen = view?.browsers.find((b) => b.name === preferred) ?? null;
  return (
    <section data-testid="desktop-settings">
      <h2>Desktop</h2>
      <p className="muted">
        Somi can open any app installed on this Mac, a web page in a browser you name, or a private (incognito) window. It looks for apps in Applications and System Applications,
        launches them with macOS <code>open</code>, and never runs shell commands. Private windows leave the address out of Somi&apos;s task log.
      </p>
      <div className="row-status">
        {view ? `${view.count} apps found` : 'Looking for apps…'}{' '}
        <button type="button" onClick={() => void refresh()} disabled={busy} data-testid="desktop-refresh">
          {busy ? 'Scanning…' : 'Refresh app list'}
        </button>
      </div>
      <label>
        Browser for private windows and links{' '}
        <select
          data-testid="desktop-browser"
          value={preferred ?? ''}
          onChange={(e) => void window.somi.updatePreferences({ preferredBrowser: e.target.value || null })}
        >
          <option value="">System default{view?.defaultBrowser ? ` (${view.defaultBrowser})` : ''}</option>
          {preferred && !chosen ? <option value={preferred}>{preferred} (not found)</option> : null}
          {(view?.browsers ?? []).map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
              {b.privateWindows ? '' : ' (no private windows)'}
            </option>
          ))}
        </select>
      </label>
      {msg ? <p className="muted" role="status">{msg}</p> : null}
    </section>
  );
}
