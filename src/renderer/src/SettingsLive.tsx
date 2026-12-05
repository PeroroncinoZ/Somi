import { useState } from 'react';
import { DEFAULT_MUSE_SETTINGS, parseSpreadsheetId, SheetCheckResult, type MuseSettings } from '../../shared/muse';
import { DEFAULT_INSTINCT_SETTINGS, normalizeHandle, type InstinctDoorbell } from '../../shared/messages';
import type { AppState } from '../../shared/schemas';

/** Mode, model, Google account and the Sera/Seori bridge settings. No credential ever passes through this view. */

export function ModelSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  const usage = state.snapshot?.modelUsage;
  const [msg, setMsg] = useState<string | null>(null);
  const [budget, setBudget] = useState(String(prefs?.modelDailyTokenBudget ?? 200_000));
  const configured = state.shell.model.configured;
  const used = usage ? usage.inputTokens + usage.outputTokens : 0;

  async function importKey() {
    setMsg(null);
    const res = await window.somi.importModelKey();
    setMsg(res.ok ? 'Key saved (encrypted with your macOS Keychain). The clipboard was cleared.' : res.error);
  }
  async function clearKey() {
    setMsg(null);
    const res = await window.somi.clearModelKey();
    setMsg(res.ok ? 'Key removed.' : res.error);
  }
  async function saveBudget() {
    setMsg(null);
    const n = Number(budget);
    const res = await window.somi.updatePreferences({ modelDailyTokenBudget: n });
    setMsg(res.ok ? 'Budget saved.' : 'Enter a whole number between 10,000 and 5,000,000.');
  }

  return (
    <section>
      <h2>Model (Claude Haiku 5.5)</h2>
      <p className="muted">
        Somi uses Claude for free-form requests in live mode: one planning call per message, plus one short call to phrase a finished agent result. Fixed commands
        work without it. Somi sends recent chat with emails, phone numbers and sheet links removed, never your credentials.
      </p>
      <div className="row-status" data-testid="model-status">
        Key: <strong>{configured ? 'saved' : 'not set'}</strong>
        {!state.shell.model.secureStorageAvailable && ' · secure storage unavailable, so Somi will not store a key'}
      </div>
      <div className="button-row">
        <button className="primary" onClick={() => void importKey()} data-testid="model-import-key" title="Copy your key from console.anthropic.com first">
          {configured ? 'Replace key from clipboard' : 'Import key from clipboard'}
        </button>
        {configured && (
          <button onClick={() => void clearKey()} data-testid="model-clear-key">
            Remove key
          </button>
        )}
      </div>
      <div className="field">
        <label htmlFor="model-budget">Daily token budget (input + output, rolling 24 h)</label>
        <div className="row">
          <input id="model-budget" value={budget} onChange={(e) => setBudget(e.target.value)} inputMode="numeric" data-testid="model-budget" />
          <button onClick={() => void saveBudget()}>Save</button>
        </div>
        <div className="muted" data-testid="model-usage">
          Last 24 h: {usage?.calls ?? 0} calls · {used.toLocaleString('en-US')} of {(prefs?.modelDailyTokenBudget ?? 0).toLocaleString('en-US')} tokens
          {usage && ` (${usage.inputTokens.toLocaleString('en-US')} in, ${usage.outputTokens.toLocaleString('en-US')} out)`}
        </div>
      </div>
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}

/** Approval policy (moved out of Model: it applies to every agent task, model or not). */
export function ApprovalsSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  return (
    <section data-testid="approvals-settings">
      <h2>Approvals</h2>
      <div className="field">
        <label className="check" htmlFor="never-ask">
          <input
            id="never-ask"
            type="checkbox"
            checked={prefs?.askBefore === 'never'}
            onChange={(e) => {
              if (e.target.checked) {
                const ok = window.confirm(
                  'Run every task without asking?\n\nSomi will post, reply, submit, send messages and email, and add or change calendar events through Sera and Seori with no approval card. Use Cancel on a task to stop it. Somi still asks for money actions (payments, transfers, purchases), when an answer fails its checks, when a send can’t be confirmed, and for Duo.',
                );
                if (!ok) return;
                void window.somi.updatePreferences({ askBefore: 'never' });
              } else {
                void window.somi.updatePreferences({ askBefore: 'important' });
              }
            }}
            data-testid="never-ask"
          />
          Run tasks without asking me
        </label>
        {prefs?.askBefore === 'never' ? (
          <div className="alert warn" data-testid="never-ask-on">
            On: Somi runs every task, including posts, messages, emails and calendar changes, without an approval card. Cancel stops a running task. Somi still asks
            for money actions (payments, transfers, purchases), when an agent's answer fails its checks, when a send can't be confirmed (it never resends on its own), and for Duo.
          </div>
        ) : (
          <>
            <label htmlFor="ask-before">Ask before</label>
            <select
              id="ask-before"
              value={prefs?.askBefore ?? 'important'}
              onChange={(e) => void window.somi.updatePreferences({ askBefore: e.target.value as 'important' | 'every_agent_task' })}
              data-testid="ask-before"
            >
              <option value="important">Important actions only (default)</option>
              <option value="every_agent_task">Every agent task</option>
            </select>
            <div className="muted">
              Important actions: posting, replying, submitting, messaging or emailing people, buying, booking, deleting, or changing settings. Read-only lookups and
              connection tests run without asking; read-only rows tell the agent not to change anything.
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function ModeSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  const live = state.shell.effectiveMode === 'live';
  const wanted = prefs?.liveMode ?? false;
  return (
    <section>
      <h2>Mode</h2>
      <div className="segmented" role="radiogroup">
        <button role="radio" aria-checked={!wanted} className={!wanted ? 'active' : ''} onClick={() => void window.somi.updatePreferences({ liveMode: false })} data-testid="mode-demo">
          Demo
        </button>
        <button role="radio" aria-checked={wanted} className={wanted ? 'active' : ''} onClick={() => void window.somi.updatePreferences({ liveMode: true })} data-testid="mode-live">
          Live
        </button>
      </div>
      <p className="muted">
        Running now: <strong>{live ? 'Live' : 'Demo'}</strong>
        {state.shell.forcedDemo && ' (forced by npm run demo)'}. Demo never contacts any service. Live enables the Muse bridge, which uses your Google account; each dispatch needs your
        approval.
      </p>
      {!state.shell.forcedDemo && wanted !== live && (
        <div className="button-row">
          <button className="primary" onClick={() => void window.somi.relaunch()}>
            Relaunch to apply
          </button>
        </div>
      )}
    </section>
  );
}

export function GoogleSection({ state }: { state: AppState }) {
  const g = state.shell.google;
  const live = state.shell.effectiveMode === 'live';
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ ok: boolean; error?: string; value?: unknown }>, okMsg?: (v: unknown) => string | null) => {
    setBusy(true);
    setMsg(null);
    const res = (await fn()) as { ok: true; value: unknown } | { ok: false; error: string };
    setBusy(false);
    setMsg(res.ok ? (okMsg?.(res.value) ?? null) : res.error);
  };

  return (
    <section>
      <h2>Google account</h2>
      {!g.secureStorageAvailable && <div className="alert error">macOS secure storage is unavailable, so Somi cannot store Google credentials.</div>}
      <p className="muted" data-testid="google-status">
        OAuth client: {g.clientConfigured ? 'imported (stored encrypted)' : 'not imported'} · Account:{' '}
        {g.connecting ? 'waiting for browser sign-in…' : g.connected ? (g.email ?? 'connected') : 'not connected'}
      </p>
      {!g.clientConfigured && (
        <ol className="steps-guide">
          <li>In Google Cloud Console, enable the Google Sheets API and Gmail API.</li>
          <li>Configure the OAuth consent screen and add your own address as a test user.</li>
          <li>Create an OAuth client of type “Desktop app” and download its JSON file.</li>
          <li>Import that file here. Somi reads it in the background process and stores it encrypted; never paste it anywhere.</li>
        </ol>
      )}
      <div className="button-row">
        <button disabled={busy || !g.secureStorageAvailable} onClick={() => void run(() => window.somi.importGoogleClient(), (v) => ((v as { imported?: boolean }).imported ? 'OAuth client imported.' : null))}>
          {g.clientConfigured ? 'Replace OAuth client file…' : 'Import OAuth client file…'}
        </button>
        {g.connected ? (
          <button disabled={busy} onClick={() => void run(() => window.somi.disconnectGoogle(), () => 'Disconnected.')}>
            Disconnect &amp; revoke
          </button>
        ) : (
          <button className="primary" disabled={busy || !g.clientConfigured || !live || g.connecting} onClick={() => void run(() => window.somi.connectGoogle(), () => 'Connected.')}>
            Connect Google…
          </button>
        )}
      </div>
      {!live && <p className="muted">Connecting requires live mode.</p>}
      <p className="muted">Requested access: your email address, Google Sheets (to add and read task rows), and Gmail send-only (no reading mail). Calendar is not requested.</p>
      {g.error && <div className="alert warn">{g.error}</div>}
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}

/** Sera heads-ups (D-052): watch the task sheet's Heads-ups tab. Read only; the text is untrusted. */
export function HeadsUpSection({ state }: { state: AppState }) {
  const saved = state.snapshot?.preferences.headsUps ?? { enabled: false, tabName: 'Heads-ups' };
  const watch = state.snapshot?.headsUpWatch ?? null;
  const [tab, setTab] = useState(saved.tabName);
  const [msg, setMsg] = useState<string | null>(null);
  const live = state.shell.effectiveMode === 'live';
  async function save(enabled: boolean) {
    const res = await window.somi.updatePreferences({ headsUps: { enabled, tabName: tab.trim() || 'Heads-ups' } });
    if (!res.ok) setMsg(res.error);
  }
  async function check() {
    setMsg(null);
    const res = await window.somi.checkHeadsUpTab(tab.trim() || 'Heads-ups');
    if (!res.ok) return setMsg(res.error);
    const v = res.value as { tabName: string; headerOk: boolean; problems: string[] };
    // Use the tab's exact name from the sheet (the typed one may differ in case or spelling).
    setTab(v.tabName);
    if (v.headerOk) {
      setMsg(`Found "${v.tabName}" with the expected header (time | title | details | source). Saved.`);
      const r = await window.somi.updatePreferences({ headsUps: { enabled: saved.enabled, tabName: v.tabName } }); // saving restarts a paused watch
      if (!r.ok) setMsg(r.error);
    } else setMsg(`Found "${v.tabName}", but ${v.problems.join(' ')}`);
  }
  return (
    <section>
      <h2>Sera heads-ups</h2>
      <p className="muted">
        When Instinct texts you a heads-up, it also adds a row to this tab of the task sheet. Somi checks the tab every minute and shows new rows as Sera speech bubbles and in
        chat. Somi only reads the tab, treats the text as untrusted, and never acts on it. The first check records what's already there without showing it.
      </p>
      <label className="check" htmlFor="heads-ups-on">
        <input id="heads-ups-on" type="checkbox" checked={saved.enabled} onChange={(e) => void save(e.target.checked)} data-testid="heads-ups-on" />
        Show Sera's heads-ups
      </label>
      <div className="field">
        <label htmlFor="heads-ups-tab">Tab name (columns: time | title | details | source)</label>
        <div className="row">
          <input id="heads-ups-tab" value={tab} onChange={(e) => setTab(e.target.value)} data-testid="heads-ups-tab" />
          <button disabled={!live} onClick={() => void check()} data-testid="heads-ups-check">
            Check tab
          </button>
          <button onClick={() => void save(saved.enabled)}>Save</button>
        </div>
      </div>
      {watch && watch.state !== 'off' && (
        <div className={`alert ${watch.state === 'ok' || watch.state === 'demo' ? 'ok-box' : 'warn'}`} data-testid="heads-ups-status">
          {watch.state === 'ok' ? `Watching. Last check ${watch.lastCheckAt ? new Date(watch.lastCheckAt).toLocaleTimeString() : '—'}.` : watch.message}
        </div>
      )}
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}

/** The calendar Seori adds course dates to (D-046). Unset → every calendar write asks first. */
export function CalendarSection({ state }: { state: AppState }) {
  const saved = state.snapshot?.preferences.calendarName ?? '';
  const [name, setName] = useState(saved);
  const [msg, setMsg] = useState<string | null>(null);
  async function save() {
    const value = name.trim();
    const res = await window.somi.updatePreferences({ calendarName: value ? value : null });
    setMsg(res.ok ? (value ? `Saved. Course dates from an instructor or TA go to "${value}" without asking; anything else asks first.` : 'Cleared. Every calendar event will ask first.') : res.error);
  }
  return (
    <section>
      <h2>Calendar for Seori's events</h2>
      <p className="muted">
        When you ask for a course date on your calendar, Sera looks it up, Somi checks it, and Seori adds it to this Google Calendar (by its name). With a calendar saved here,
        an event from an instructor or TA post with a known start time is added without asking, and you get a callout with the link. Everything else shows a preview first.
      </p>
      <div className="field">
        <label htmlFor="calendar-name">Calendar name (exactly as it appears in Google Calendar)</label>
        <div className="row">
          <input id="calendar-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Somi Test" data-testid="calendar-name" />
          <button onClick={() => void save()} data-testid="calendar-save">
            Save
          </button>
        </div>
      </div>
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}

/** How Somi wakes Instinct. The handle is a setting, never a secret; Somi never reads Messages. */
export function InstinctSection({ state }: { state: AppState }) {
  const saved = state.snapshot?.preferences.instinct ?? DEFAULT_INSTINCT_SETTINGS;
  const [doorbell, setDoorbell] = useState<InstinctDoorbell>(saved.doorbell);
  const [handle, setHandle] = useState(saved.handle ?? '');
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setMsg(null);
    const normalized = handle.trim() ? normalizeHandle(handle) : null;
    if (handle.trim() && !normalized) return setMsg('Enter a phone number (for example +12065550123) or an email address.');
    const res = await window.somi.updatePreferences({ instinct: { doorbell, handle: normalized } });
    if (res.ok && normalized) setHandle(normalized);
    setMsg(res.ok ? (doorbell === 'imessage' && !normalized ? "Saved. Until you add Instinct's handle, you'll send the wake message yourself." : 'Saved.') : res.error);
  }

  return (
    <section>
      <h2>Instinct doorbell</h2>
      <p className="muted">
        How Somi wakes Instinct after adding its row. iMessage (the default): Somi asks the Messages app on this Mac to send the wake message (task ID + row link only) from
        your account, so tasks finish on their own. It needs Instinct&apos;s handle below; without one you send the message yourself. macOS asks once for permission to
        control Messages. Manual: the task shows the message for you to copy and send. Somi never reads Messages; results come back only through the sheet.
      </p>
      <div className="field">
        <label htmlFor="instinct-doorbell">Doorbell</label>
        <select id="instinct-doorbell" value={doorbell} onChange={(e) => setDoorbell(e.target.value as InstinctDoorbell)} data-testid="instinct-doorbell">
          <option value="imessage">iMessage from this Mac (automatic)</option>
          <option value="manual">Manual (copy and send it yourself)</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="instinct-handle">Instinct’s iMessage handle (phone number or Apple ID email)</label>
        <input id="instinct-handle" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="+12065550123" data-testid="instinct-handle" />
      </div>
      <div className="button-row">
        <button className="primary" onClick={() => void save()} data-testid="instinct-save">
          Save
        </button>
      </div>
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}

export function MuseSection({ state }: { state: AppState }) {
  const saved = state.snapshot?.preferences.muse ?? DEFAULT_MUSE_SETTINGS;
  const live = state.shell.effectiveMode === 'live';
  const [sheet, setSheet] = useState(saved.spreadsheetId ?? '');
  const [tab, setTab] = useState(saved.sheetName ?? '');
  const [museEmail, setMuseEmail] = useState(saved.museEmail ?? '');
  const [senderEmail, setSenderEmail] = useState(saved.senderEmail ?? state.shell.google.email ?? '');
  const [poll, setPoll] = useState(String(saved.pollIntervalSec));
  const [expiry, setExpiry] = useState(String(saved.expiryHours));
  const [msg, setMsg] = useState<string | null>(null);
  const [check, setCheck] = useState<SheetCheckResult | null>(null);

  async function save() {
    setMsg(null);
    const spreadsheetId = sheet.trim() ? parseSpreadsheetId(sheet) : null;
    if (sheet.trim() && !spreadsheetId) return setMsg('That is not a Google Sheets link or spreadsheet ID.');
    const next: MuseSettings = {
      spreadsheetId,
      sheetName: tab.trim() || null,
      museEmail: museEmail.trim() || null,
      senderEmail: senderEmail.trim() || null,
      pollIntervalSec: Number(poll),
      expiryHours: Number(expiry),
    };
    const res = await window.somi.updatePreferences({ muse: next });
    setMsg(res.ok ? 'Saved.' : res.error);
  }

  async function checkSheet() {
    setMsg(null);
    setCheck(null);
    const res = await window.somi.checkSheet(sheet, tab.trim() || null);
    if (!res.ok) return setMsg(res.error);
    const parsed = SheetCheckResult.safeParse(res.value);
    if (!parsed.success) return setMsg('Unexpected response.');
    setCheck(parsed.data);
    if (parsed.data.headerOk && parsed.data.sheetName) setTab(parsed.data.sheetName);
  }

  const mismatch = state.shell.google.email && senderEmail && state.shell.google.email.toLowerCase() !== senderEmail.trim().toLowerCase();

  return (
    <section>
      <h2>Muse bridge (email + Google Sheet)</h2>
      <p className="muted">
        Somi adds a row (task_id | assigned_to | instruction | status | result | completed_at) to your sheet, emails Muse the task ID and row link from your Muse-verified account, then checks
        that row until Muse fills in the result. No Muse API key or browser automation is used.
      </p>
      <div className="field">
        <label htmlFor="muse-sheet">Spreadsheet link or ID</label>
        <input id="muse-sheet" value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
      </div>
      <div className="field">
        <label htmlFor="muse-tab">Tab name (filled in by “Check sheet”)</label>
        <input id="muse-tab" value={tab} onChange={(e) => setTab(e.target.value)} placeholder="Sheet1" />
      </div>
      <div className="field">
        <label htmlFor="muse-email">Muse’s email address</label>
        <input id="muse-email" value={museEmail} onChange={(e) => setMuseEmail(e.target.value)} placeholder="the address you email Muse at" />
      </div>
      <div className="field">
        <label htmlFor="muse-sender">Your Muse-verified email (must match the connected Google account)</label>
        <input id="muse-sender" value={senderEmail} onChange={(e) => setSenderEmail(e.target.value)} />
      </div>
      {mismatch && <div className="alert warn">The connected Google account is {state.shell.google.email}. Somi will refuse to send from a different address.</div>}
      <div className="row">
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="muse-poll">Check every (seconds, 30–3600)</label>
          <input id="muse-poll" value={poll} onChange={(e) => setPoll(e.target.value)} inputMode="numeric" />
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="muse-expiry">Give up after (hours, 1–168)</label>
          <input id="muse-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)} inputMode="numeric" />
        </div>
      </div>
      <div className="button-row">
        <button disabled={!live || !state.shell.google.connected || !sheet.trim()} onClick={() => void checkSheet()}>
          Check sheet
        </button>
        <button className="primary" onClick={() => void save()} data-testid="muse-save">
          Save
        </button>
        <button disabled={!live} onClick={() => void window.somi.sendChat('Test Muse connection')} data-testid="muse-test">
          Prepare connection test
        </button>
        <button disabled={!live} onClick={() => void window.somi.sendChat('Test Instinct connection')} data-testid="instinct-test">
          Prepare Instinct test
        </button>
      </div>
      <p className="muted">
        Instinct uses the same sheet and tab (rows assigned to “instinct”); it needs only the spreadsheet and tab, not the email fields. Somi never messages
        Instinct: after you approve, the task shows a short message for you to send Instinct yourself, and Somi starts checking the row when you choose “I sent
        it”. Somi never asks for your NetID password or Duo codes.
      </p>
      {check && (
        <div className={`alert ${check.headerOk ? 'ok-box' : 'warn'}`}>
          {check.headerOk ? `“${check.title}” → tab “${check.sheetName}” has the expected header. Save to use it.` : `“${check.title}”: ${check.problems.join(' ')} Tabs: ${check.tabs.join(', ')}`}
        </div>
      )}
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}
