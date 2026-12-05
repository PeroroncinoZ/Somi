import { useEffect, useState } from 'react';
import { UiTab } from '../../shared/ipc';
import { TaskId, type CalloutEvent } from '../../shared/schemas';
import { CONSTRUCT_NAME } from './character/FaceCard';
import { useReducedMotion } from './character/useReducedMotion';
import { AgentsView } from './AgentsView';
import { ChatView } from './ChatView';
import { SettingsView, type SettingsGroup } from './SettingsView';
import { TasksView } from './TasksView';
import { useAppState } from './useAppState';
import { useVoicePlayer } from './voice';

export function ChatApp() {
  const state = useAppState();
  useVoicePlayer(); // the chat window plays Somi's spoken replies (it hides rather than closes)
  const [tab, setTab] = useState<UiTab>('chat');
  const [settingsGroup, setSettingsGroup] = useState<SettingsGroup>('general');
  const openSettings = (g: SettingsGroup) => {
    setSettingsGroup(g);
    setTab('settings');
  };
  const [focusTask, setFocusTask] = useState<{ id: string; n: number } | null>(null);

  useEffect(
    () =>
      window.somi.onOpenTab((t) => {
        const parsed = UiTab.safeParse(t);
        if (parsed.success) setTab(parsed.data);
      }),
    [],
  );
  useEffect(
    () =>
      window.somi.onFocusTask((id) => {
        const parsed = TaskId.safeParse(id);
        if (!parsed.success) return;
        setTab('tasks');
        setFocusTask((f) => ({ id: parsed.data, n: (f?.n ?? 0) + 1 }));
      }),
    [],
  );

  const snap = state?.snapshot ?? null;
  useReducedMotion(snap?.preferences.reduceMotion);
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
      <nav
        className="tabs"
        role="tablist"
        aria-label="Somi"
        onKeyDown={(e) => {
          // Arrow keys move between tabs (WAI-ARIA tabs pattern).
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const order = ['chat', 'tasks', 'agents', 'settings'] as const;
          const next = order[(order.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length]!;
          setTab(next);
          (e.currentTarget.querySelector(`[data-testid="tab-${next}"]`) as HTMLButtonElement | null)?.focus();
        }}
      >
        {(['chat', 'tasks', 'agents', 'settings'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} className={tab === t ? 'active' : ''} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
            {t === 'chat' ? 'Chat' : t === 'tasks' ? `Tasks${active ? ` (${active})` : ''}` : t === 'agents' ? 'Agents' : 'Settings'}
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
          <button className="link" onClick={() => openSettings('general')}>
            Open Settings
          </button>
        </div>
      )}
      {state && state.shell.notices.length > 0 && tab !== 'settings' && <Notices notices={state.shell.notices} />}
      <main className="content">
        {tab === 'chat' && <ChatView snapshot={snap} app={state} />}
        {tab === 'tasks' && <TasksView snapshot={snap} focus={focusTask} />}
        {tab === 'agents' && <AgentsView snapshot={snap} onOpenSettings={() => openSettings('agents')} />}
        {tab === 'settings' && state && <SettingsView state={state} group={settingsGroup} onGroup={setSettingsGroup} />}
      </main>
    </div>
  );
}

const NOTICE_LABEL: Record<CalloutEvent['kind'], string> = { done: 'Done', 'needs-you': 'Needs you', duo: 'Duo', failed: 'Failed' };

/** The same events the callout banner shows, reachable from the keyboard. */
function Notices({ notices }: { notices: CalloutEvent[] }) {
  return (
    <ul className="notices" data-testid="notices" aria-label="Updates from Somi">
      {notices.slice(0, 3).map((n) => (
        <li key={n.id} className={`notice kind-${n.kind}`} data-testid="notice">
          <span className={`notice-kind kind-${n.kind}`}>{NOTICE_LABEL[n.kind]}</span>
          {n.agent && <span className={`construct-tag construct-${n.agent}`}>{CONSTRUCT_NAME[n.agent]}</span>}
          <span className="notice-title">{n.title}</span>
          <button className="link small" onClick={() => void window.somi.openTask(n.taskId)} data-testid="notice-open">
            Open task
          </button>
          <button className="notice-x" onClick={() => void window.somi.dismissCallout(n.id)} aria-label={`Dismiss: ${n.title}`}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
