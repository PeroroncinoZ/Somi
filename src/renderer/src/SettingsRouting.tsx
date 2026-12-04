/**
 * Settings → Routing (M8 Part 3, D-069): the table that decides which construct
 * handles a request after the model plans. Keyword or phrase → construct; a
 * request matching exactly one construct goes there. Saved as a preference.
 */
import { useState } from 'react';
import type { AppState } from '../../shared/schemas';
import { DEFAULT_ROUTING_RULES, RouteConstruct, RoutingRule, RoutingRules, singleConstruct, type RoutingRule as Rule } from '../../shared/routing';

const LABEL: Record<RouteConstruct, string> = { instinct: 'Sera (Instinct)', muse: 'Seori (Muse)', desktop: 'Desktop action' };

export function RoutingSection({ state }: { state: AppState }) {
  const rules = state.snapshot?.preferences.routing.rules ?? DEFAULT_ROUTING_RULES;
  const [phrase, setPhrase] = useState('');
  const [construct, setConstruct] = useState<RouteConstruct>('instinct');
  const [tryText, setTryText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  async function save(next: Rule[]) {
    setMsg(null);
    const parsed = RoutingRules.safeParse(next);
    if (!parsed.success) return setMsg(parsed.error.issues[0]?.message ?? 'That table is not valid.');
    const res = await window.somi.updatePreferences({ routing: { rules: parsed.data } });
    if (!res.ok) setMsg(res.error);
  }
  function add() {
    const r = RoutingRule.safeParse({ phrase, construct });
    if (!r.success) return setMsg(r.error.issues[0]?.message ?? 'Not a valid phrase.');
    if (rules.some((x) => x.phrase === r.data.phrase)) return setMsg(`"${r.data.phrase}" is already in the table.`);
    setPhrase('');
    void save([...rules, r.data]);
  }

  const verdict = tryText.trim() ? singleConstruct(tryText, rules) : null;

  return (
    <section data-testid="routing-settings">
      <h2>Routing</h2>
      <p className="muted">
        After Somi plans, this table decides who handles a request. If a request matches words for exactly one construct, it goes there, even if the model picked another. If
        it matches none, or several, the model&apos;s choice stands. Naming a construct (&quot;ask Seori…&quot;) always wins. A trailing placeholder such as &lt;app&gt; means
        &quot;followed by something&quot;.
      </p>
      <table className="routing-table">
        <thead>
          <tr>
            <th>Keyword or phrase</th>
            <th>Construct</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rules.map((r, i) => (
            <tr key={`${r.phrase}-${i}`} data-testid="routing-rule">
              <td>{r.phrase}</td>
              <td>
                <select
                  aria-label={`Construct for ${r.phrase}`}
                  value={r.construct}
                  onChange={(e) => void save(rules.map((x, j) => (j === i ? { ...x, construct: RouteConstruct.parse(e.target.value) } : x)))}
                >
                  {RouteConstruct.options.map((c) => (
                    <option key={c} value={c}>
                      {LABEL[c]}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <button className="link small" onClick={() => void save(rules.filter((_, j) => j !== i))} aria-label={`Remove ${r.phrase}`}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <input value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="office hours" aria-label="New keyword or phrase" data-testid="routing-phrase" />
        <select value={construct} onChange={(e) => setConstruct(RouteConstruct.parse(e.target.value))} aria-label="Construct for the new phrase" data-testid="routing-construct">
          {RouteConstruct.options.map((c) => (
            <option key={c} value={c}>
              {LABEL[c]}
            </option>
          ))}
        </select>
        <button onClick={add} data-testid="routing-add">
          Add
        </button>
        <button onClick={() => void save(DEFAULT_ROUTING_RULES)} data-testid="routing-reset">
          Reset to defaults
        </button>
      </div>
      <div className="field">
        <label htmlFor="routing-try">Try a request</label>
        <input id="routing-try" value={tryText} onChange={(e) => setTryText(e.target.value)} placeholder="what's due on gradescope this week" data-testid="routing-try" />
        {tryText.trim() && (
          <p className="muted" data-testid="routing-verdict">
            {verdict ? `→ ${LABEL[verdict.construct]} (matched: ${verdict.phrases.join(', ')})` : 'No single construct matches: the model decides.'}
          </p>
        )}
      </div>
      {msg && <div className="alert warn">{msg}</div>}
    </section>
  );
}
