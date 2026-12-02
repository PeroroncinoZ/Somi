import { useEffect, useState } from 'react';
import { UiTab } from '../../shared/ipc';
import { ChatView } from './ChatView';
import { SettingsView } from './SettingsView';
import { TasksView } from './TasksView';
import { useAppState } from './useAppState';

export function ChatApp() {
  const state = useAppState();
  const [tab, setTab] = useState<UiTab>('chat');

  useEffect(
    () =>
      window.somi.onOpenTab((t) => {
        const parsed = UiTab.safeParse(t);
        if (parsed.success) setTab(parsed.data);
      }),
    [],
  );

  const snap = state?.snapshot ?? null;
  const active = snap?.tasks.filter((t) => !['succeeded', 'failed', 'cancelled'].includes(t.status)).length ?? 0;

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <span className={`dot dot-${snap?.characterState ?? 'idle'}`} />
          Somi
        </div>
        {snap?.mode === 'demo' && (
          <div className="demo-banner" data-testid="demo-indicator" title="Fixture data and simulated services only. Nothing is posted, sent, or written to a real account.">
            Demo mode — no external actions
          </div>
        )}
        {snap?.mode === 'live' && (
          <div className="live-banner" data-testid="live-indicator" title="Live adapters are enabled. Every external action needs your approval first.">
            Live mode — actions need approval
          </div>
        )}
      </header>
      <nav className="tabs" role="tablist">
        {(['chat', 'tasks', 'settings'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
            {t === 'chat' ? 'Chat' : t === 'tasks' ? `Tasks${active ? ` (${active})` : ''}` : 'Settings'}
          </button>
        ))}
      </nav>
      {state && !state.shell.runtimeAvailable && (
        <div className="alert error">
          Task runtime unavailable{state.shell.runtimeError ? `: ${state.shell.runtimeError}` : '.'} Chat and tasks are paused until it restarts.
        </div>
      )}
      {state && snap && !state.shell.forcedDemo && snap.preferences.liveMode !== (state.shell.effectiveMode === 'live') && (
        <div className="alert warn" data-testid="relaunch-alert">
          Mode change takes effect after a relaunch.{' '}
          <button className="link" onClick={() => void window.somi.relaunch()}>
            Relaunch Somi
          </button>
        </div>
      )}
      {state && state.shell.shortcut.error && tab !== 'settings' && (
        <div className="alert warn" data-testid="shortcut-alert">
          {state.shell.shortcut.error}{' '}
          <button className="link" onClick={() => setTab('settings')}>
            Open Settings
          </button>
        </div>
      )}
      <main className="content">
        {tab === 'chat' && <ChatView snapshot={snap} onOpenTasks={() => setTab('tasks')} />}
        {tab === 'tasks' && <TasksView snapshot={snap} />}
        {tab === 'settings' && state && <SettingsView state={state} />}
      </main>
    </div>
  );
}
