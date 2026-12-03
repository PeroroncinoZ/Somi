/**
 * First-run setup checklist (M7). Every item shows its real state (live, demo
 * or unconfigured), can be skipped, and "Set up" opens Settings. Reachable
 * again from Settings → Setup and data.
 */
import { setupItems, type SetupItemId } from '../../shared/setup';
import { useAppState } from './useAppState';

export function SetupApp() {
  const state = useAppState();
  if (!state) return <main className="setup-app">Loading…</main>;
  const prefs = state.snapshot?.preferences;
  const items = setupItems(state);
  const save = (patch: { done?: boolean; skipped?: SetupItemId[] }) => {
    if (!prefs) return;
    void window.somi.updatePreferences({ setup: { ...prefs.setup, ...patch } });
  };
  const skip = (id: SetupItemId, on: boolean) => {
    if (!prefs) return;
    const set = new Set(prefs.setup.skipped);
    if (on) set.add(id);
    else set.delete(id);
    save({ skipped: [...set] });
  };
  const finish = () => {
    save({ done: true });
    void window.somi.closeSetup();
  };

  return (
    <main className="setup-app" data-testid="setup">
      <h1>Set up Somi</h1>
      <p className="muted">
        Everything here is optional: Somi works in demo mode with nothing set up, and each part works on its own. Skip anything you don&apos;t use.
        {state.shell.app.packaged
          ? ' This installed Somi keeps its own data and keys, separate from the development build, so enter each key here once. Somi never copies keys between them.'
          : ''}
      </p>
      <p className="muted">
        Mode: <strong>{state.shell.effectiveMode}</strong>
        {state.shell.effectiveMode === 'demo' ? ' (demo makes no outside requests; switch to live in Settings → Mode)' : ''}
      </p>
      <ul className="setup-list">
        {items.map((item) => (
          <li key={item.id} className={item.skipped ? 'setup-skipped' : ''} data-testid={`setup-${item.id}`}>
            <div className="conn-head">
              <strong>{item.label}</strong>
              <span className={`badge badge-mode-${item.status}`}>{item.skipped && item.status === 'unconfigured' ? 'skipped' : item.status}</span>
            </div>
            <div className="muted">{item.detail}</div>
            <div className="setup-actions">
              <button type="button" onClick={() => void window.somi.openSettings()}>
                Set up ({item.where})
              </button>
              <button type="button" onClick={() => skip(item.id, !item.skipped)}>
                {item.skipped ? 'Undo skip' : 'Skip'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <div className="setup-footer">
        <button type="button" className="primary" onClick={finish} data-testid="setup-done">
          Done
        </button>
        <span className="muted">You can open this again from Settings → Setup and data.</span>
      </div>
    </main>
  );
}
