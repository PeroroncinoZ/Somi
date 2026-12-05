/**
 * Settings → Focus (M9, D-074): site limits with nagging and a blocking
 * screen. Rules, focus sessions and options go to the runtime, which refuses
 * anything that loosens the rules while a focus session runs.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';
import { FOCUS_BROWSERS, FocusSchedule, describeDays, describeRule, siteKey, type FocusOp, type FocusRuleKind } from '../../shared/focus';

const KIND_LABEL: Record<FocusRuleKind, string> = { always: 'Always blocked', daily_limit: 'Daily limit', schedule: 'Blocked on a schedule' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PERM_LABEL: Record<string, string> = { unknown: 'not used yet', ok: 'allowed', denied: 'not allowed', error: 'could not read' };

function minutesLabel(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function FocusSection({ state }: { state: AppState }) {
  const focus = state.snapshot?.focus;
  const shell = state.shell.focus;
  const timeZone = state.snapshot?.preferences.timeZone;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Add-a-rule form
  const [site, setSite] = useState('');
  const [kind, setKind] = useState<FocusRuleKind>('daily_limit');
  const [limit, setLimit] = useState('30');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  // Session form
  const [sessionSites, setSessionSites] = useState('');
  const [sessionMinutes, setSessionMinutes] = useState('60');

  async function send(op: FocusOp): Promise<boolean> {
    setMsg(null);
    const res = await window.somi.updateFocus(op);
    if (!res.ok) {
      setMsg({ ok: false, text: res.error });
      return false;
    }
    const out = res.value as { ok: boolean; message?: string; error?: string };
    setMsg(out.ok ? { ok: true, text: out.message ?? 'Saved.' } : { ok: false, text: out.error ?? 'Refused.' });
    return out.ok;
  }

  async function addRule() {
    if (kind === 'daily_limit') {
      const n = Number(limit);
      if (!Number.isInteger(n) || n < 1 || n > 1440) return setMsg({ ok: false, text: 'A daily limit is 1 to 1440 minutes.' });
      if (await send({ op: 'add', site, kind, limitMin: n })) setSite('');
      return;
    }
    if (kind === 'schedule') {
      const schedule = FocusSchedule.safeParse({ days, ranges: [{ start, end }] });
      if (!schedule.success) return setMsg({ ok: false, text: 'Pick at least one day and a start and end time that differ.' });
      if (await send({ op: 'add', site, kind, schedule: schedule.data })) setSite('');
      return;
    }
    if (await send({ op: 'add', site, kind })) setSite('');
  }

  if (!focus) return null;
  const used = new Map(focus.today.map((t) => [t.site, t.seconds]));
  const session = focus.session;
  const endsAt = session ? new Date(session.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone }) : null;

  return (
    <>
      <section data-testid="focus-settings">
        <h2>Focus</h2>
        <p className="muted">
          Somi watches the active tab in a supported browser while a rule is on. Five minutes before a daily limit it nudges you; at the limit (or on a blocked site) it scolds
          you, and if you&apos;re still there 30 seconds later it covers the browser window until you close the tab, take five more minutes, or say why you need it for school.
          It never blocks other apps, and Cmd-Tab always works. Nothing happens while Somi is Hidden.
        </p>

        <h3>Focus session</h3>
        {session ? (
          <div className="focus-session" data-testid="focus-session">
            <p>
              On until <strong>{endsAt}</strong>: {session.sites.map(siteKey).join(', ')}. Rules can only get stricter until then.
            </p>
            <div className="row">
              <label>
                Extend by{' '}
                <input type="number" min={1} max={720} value={sessionMinutes} onChange={(e) => setSessionMinutes(e.target.value)} style={{ width: 70 }} aria-label="Minutes to extend" /> min
              </label>
              <button onClick={() => void send({ op: 'start_session', sites: [], minutes: Number(sessionMinutes) || 0 })}>Extend</button>
            </div>
          </div>
        ) : (
          <div className="row focus-session-form">
            <input
              value={sessionSites}
              onChange={(e) => setSessionSites(e.target.value)}
              placeholder="youtube.com, reddit.com (empty: the sites below)"
              aria-label="Sites for the focus session"
              data-testid="focus-session-sites"
            />
            <input type="number" min={1} max={720} value={sessionMinutes} onChange={(e) => setSessionMinutes(e.target.value)} style={{ width: 70 }} aria-label="Session minutes" />
            <span className="muted">min</span>
            <button
              data-testid="focus-session-start"
              onClick={() =>
                void send({
                  op: 'start_session',
                  sites: sessionSites
                    .split(/[\s,]+/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                  minutes: Number(sessionMinutes) || 0,
                })
              }
            >
              Start
            </button>
          </div>
        )}

        <h3>Rules</h3>
        {focus.rules.length === 0 && <p className="muted">No rules yet.</p>}
        <ul className="focus-rules">
          {focus.rules.map((r) => (
            <li key={r.id} data-testid="focus-rule" className={r.enabled ? '' : 'off'}>
              <label className="focus-rule-toggle">
                <input type="checkbox" checked={r.enabled} onChange={(e) => void send({ op: 'update', id: r.id, enabled: e.target.checked })} aria-label={`Rule on: ${describeRule(r)}`} />
                <span>{describeRule(r)}</span>
              </label>
              {r.kind === 'daily_limit' && (
                <input
                  type="number"
                  min={1}
                  max={1440}
                  defaultValue={r.limitMin ?? 30}
                  key={`${r.id}-${r.limitMin}`}
                  style={{ width: 70 }}
                  aria-label={`Daily limit for ${siteKey(r.site)}`}
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isInteger(n) && n !== r.limitMin) void send({ op: 'update', id: r.id, limitMin: n });
                  }}
                />
              )}
              <span className="muted">{minutesLabel(used.get(siteKey(r.site)) ?? 0)} today</span>
              <button onClick={() => void send({ op: 'remove', id: r.id })} aria-label={`Remove ${describeRule(r)}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>

        <div className="focus-add" data-testid="focus-add">
          <input value={site} onChange={(e) => setSite(e.target.value)} placeholder="youtube.com or youtube.com/shorts" aria-label="Website" data-testid="focus-add-site" />
          <select value={kind} onChange={(e) => setKind(e.target.value as FocusRuleKind)} aria-label="Kind of rule" data-testid="focus-add-kind">
            {(Object.keys(KIND_LABEL) as FocusRuleKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          {kind === 'daily_limit' && (
            <label>
              <input type="number" min={1} max={1440} value={limit} onChange={(e) => setLimit(e.target.value)} style={{ width: 70 }} aria-label="Minutes a day" data-testid="focus-add-limit" />{' '}
              min a day
            </label>
          )}
          {kind === 'schedule' && (
            <span className="focus-schedule">
              {DAYS.map((d, i) => (
                <label key={d} className="focus-day">
                  <input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays(e.target.checked ? [...days, i].sort() : days.filter((x) => x !== i))} />
                  {d}
                </label>
              ))}
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label="From" />
              <span>–</span>
              <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Until" />
              <span className="muted">({describeDays(days.length ? days : [0])})</span>
            </span>
          )}
          <button className="primary" disabled={!site.trim()} onClick={() => void addRule()} data-testid="focus-add-save">
            Add rule
          </button>
        </div>
        {msg && (
          <p className={msg.ok ? 'muted' : 'error'} role="status" data-testid="focus-message">
            {msg.text}
          </p>
        )}

        <h3>Options</h3>
        <label className="row">
          <input type="checkbox" checked={focus.settings.speakAloud} onChange={(e) => void send({ op: 'settings', settings: { speakAloud: e.target.checked } })} />
          Speak scoldings aloud (ElevenLabs; at most one line every 10 minutes; separate from Speak replies)
        </label>
        <label className="row">
          <input type="checkbox" checked={focus.settings.freshLines} onChange={(e) => void send({ op: 'settings', settings: { freshLines: e.target.checked } })} data-testid="focus-fresh-lines" />
          Write fresh lines with Claude (sends only the site&apos;s name, minutes and the next deadline&apos;s title; never a URL)
        </label>
        <label className="row">
          &quot;5 more minutes&quot; per site per day{' '}
          <select value={focus.settings.snoozesPerDay} onChange={(e) => void send({ op: 'settings', settings: { snoozesPerDay: Number(e.target.value) } })} aria-label="Snoozes per day">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section data-testid="focus-browsers">
        <h2>Browsers</h2>
        <p className="muted">
          Somi reads only the active tab&apos;s address, every 5 seconds while a rule is on, with a fixed AppleScript. macOS asks once per browser (Automation). If you said no,
          allow it in System Settings → Privacy & Security → Automation → Somi. Private and incognito windows count toward your limits but leave no activity entries.
        </p>
        <ul className="focus-browsers">
          {FOCUS_BROWSERS.map((b) => (
            <li key={b.bundleId}>
              <strong>{b.name}</strong>{' '}
              {b.supported ? <span className="muted">· {PERM_LABEL[shell.browsers[b.bundleId] ?? 'unknown']} · {b.note}</span> : <span className="muted">· not supported</span>}
            </li>
          ))}
        </ul>
        <p className="muted">
          {shell.polling ? `Watching now${shell.tickMs !== null ? ` (about ${shell.tickMs} ms per check)` : ''}.` : focus.active ? 'Not watching (this build or Mac can’t).' : 'Not watching: no rule is on.'}
        </p>
        {shell.note && <p className="error">{shell.note}</p>}
        <p className="muted">
          Stored on this Mac: your rules, minutes per site per day (30 days), and &quot;for school&quot; reasons for the weekly summary. Never stored: addresses, page titles or
          when you visited. Diagnostics exports leave out sites and reasons. Delete all Somi data removes them.
        </p>
      </section>
    </>
  );
}
