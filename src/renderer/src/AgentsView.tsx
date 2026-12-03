import type { HeadsUpView, HeadsUpWatchStatus } from '../../shared/heads-up';
import { buildBoard, type BoardTask, type ConstructLane, type Lane } from '../../shared/board';
import type { RuntimeSnapshot } from '../../shared/schemas';
import { ART } from './character/art';
import { AGENT_ART } from './character/art-map';
import { Portrait } from './Portrait';
import { relative, useNow } from './useAppState';

const NAME: Record<Lane, string> = { core: 'Somi', seori: 'Seori', sera: 'Sera' };
const ROLE: Record<Lane, string> = {
  core: 'Core · plans, checks, keeps track',
  seori: 'Muse · calendar and reminders',
  sera: 'Instinct · course sites, as you',
};
const VECTOR_ACCENT: Record<Lane, string> = { core: 'var(--blue)', seori: 'var(--pink)', sera: 'var(--purple-soft)' };
const MODE_LABEL: Record<string, string> = { demo: 'DEMO', live: 'LIVE', unconfigured: 'NOT SET UP', unsupported: 'UNSUPPORTED' };

/**
 * Control board: the parts of Somi under the hood and which one holds each
 * task right now. Read-only apart from opening a task or Settings.
 */
export function AgentsView({ snapshot, onOpenSettings }: { snapshot: RuntimeSnapshot | null; onOpenSettings: () => void }) {
  const now = useNow();
  if (!snapshot) return <div className="empty">Waiting for the task runtime…</div>;
  const board = buildBoard(snapshot);
  const lit = new Set(board.onTask);
  return (
    <div className="board" data-testid="board">
      <section className={`agent-card core ${lit.has('core') ? 'on-task' : ''}`} data-testid="agent-core" data-on-task={lit.has('core')}>
        <AgentHead lane="core" active={lit.has('core') || board.core.planning} />
        <div className="agent-body">
          <AgentTitle lane="core" active={lit.has('core') || board.core.planning} />
          {board.core.planning && <p className="agent-status">Planning your request…</p>}
          <TaskList tasks={board.core.active} lane="core" now={now} />
          {!board.core.planning && board.core.active.length === 0 && (
            <p className="agent-status muted">{board.onTask.length ? `Watching ${board.onTask.map((l) => NAME[l]).join(' and ')}.` : 'Idle.'}</p>
          )}
          <p className="agent-workers muted">Built-in workers: Academic · Calendar · Desktop tools</p>
        </div>
      </section>

      <svg className="board-links" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden>
        <path className={lit.has('seori') ? 'lit' : ''} d="M50 0 L50 8 L25 16 L25 24" />
        <path className={lit.has('sera') ? 'lit' : ''} d="M50 0 L50 8 L75 16 L75 24" />
      </svg>

      <div className="constructs">
        {(['seori', 'sera'] as const).map((lane) => (
          <ConstructCard key={lane} lane={lane} data={board[lane]} active={lit.has(lane)} now={now} onOpenSettings={onOpenSettings} />
        ))}
      </div>
      <HeadsUpList items={snapshot.headsUps ?? []} watch={snapshot.headsUpWatch ?? null} />
      <p className="board-note muted">
        Seori and Sera are names for Muse and Instinct inside Somi. Somi wakes them and checks every result; it can’t change how Muse or Instinct behave.
      </p>
    </div>
  );
}

/** Sera's heads-ups (D-052): everything she mirrored to the Heads-ups tab, newest first. Untrusted text. */
function HeadsUpList({ items, watch }: { items: ReadonlyArray<HeadsUpView>; watch: HeadsUpWatchStatus | null }) {
  if (items.length === 0 && (!watch || watch.state === 'off')) return null;
  return (
    <section className="heads-up-list" data-testid="heads-up-list">
      <h3>
        Sera's heads-ups <span className="untrusted-tag">UNTRUSTED TEXT</span>
      </h3>
      {watch && watch.state !== 'ok' && watch.state !== 'off' && watch.message && <p className="muted">{watch.message}</p>}
      {items.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <ul>
          {items.slice(0, 10).map((h) => (
            <li key={h.id} data-testid="heads-up-item">
              <strong>{h.demo ? 'DEMO · ' : ''}{h.title || h.hiddenNote || 'Heads-up'}</strong>
              {h.details && <span> · {h.details}</span>}
              {h.hiddenNote && h.title && <span className="muted"> · {h.hiddenNote}</span>}
              {h.source && (
                <>
                  {' '}
                  <a href={h.source} target="_blank" rel="noreferrer">
                    source
                  </a>
                </>
              )}
              <div className="muted">{h.time}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ConstructCard({ lane, data, active, now, onOpenSettings }: { lane: 'seori' | 'sera'; data: ConstructLane; active: boolean; now: number; onOpenSettings: () => void }) {
  const mode = data.connection?.mode ?? 'unconfigured';
  return (
    <section className={`agent-card construct ${lane} ${active ? 'on-task' : ''}`} data-testid={`agent-${lane}`} data-on-task={active}>
      <AgentHead lane={lane} active={active} />
      <AgentTitle lane={lane} active={active} />
      <div className="agent-conn">
        <span className={`badge badge-mode-${mode}`}>{MODE_LABEL[mode] ?? mode}</span>
        {data.connection && <span className="muted">{data.connection.label.replace(/^\w+ \((.*)\)$/, '$1')}</span>}
      </div>
      {active ? (
        <TaskList tasks={data.active} lane={lane} now={now} />
      ) : (
        <>
          <p className="agent-status muted">Idle.</p>
          {data.last && (
            <p className="agent-last muted">
              Last: <button className="link small" onClick={() => void window.somi.openTask(data.last!.taskId)}>{data.last.title}</button> · {STATUS_DONE[data.last.status] ?? data.last.status}{' '}
              {relative(data.last.updatedAt, now)}
            </p>
          )}
          {mode === 'unconfigured' && (
            <p className="agent-reason muted">
              {data.connection?.reason}{' '}
              <button className="link small" onClick={onOpenSettings}>
                Settings
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

const STATUS_DONE: Record<string, string> = { succeeded: 'done', failed: 'failed', cancelled: 'cancelled' };

function statusText(t: BoardTask, lane: Lane, now: number): string {
  switch (t.status) {
    case 'queued':
    case 'running':
      return 'Working';
    case 'waiting_external':
      return lane === 'core' ? `Waiting · next check ${relative(t.nextCheckAt, now)}` : `Waiting on ${NAME[lane]} · Somi checks ${relative(t.nextCheckAt, now)}`;
    case 'waiting_user':
      return t.inputCode === 'duo_wait' ? 'Waiting for your Duo approval' : t.inputCode === 'approval' ? 'Needs your approval' : 'Needs you';
    case 'paused':
      return 'Paused';
    default:
      return t.status;
  }
}

function TaskList({ tasks, lane, now }: { tasks: BoardTask[]; lane: Lane; now: number }) {
  if (tasks.length === 0) return null;
  const [first, ...rest] = tasks;
  return (
    <div className="agent-task" data-testid={`agent-task-${lane}`}>
      <div className={`agent-task-status st-${first!.status}`}>{statusText(first!, lane, now)}</div>
      <button className="agent-task-title link" onClick={() => void window.somi.openTask(first!.taskId)}>
        {first!.title}
      </button>
      {first!.step && <div className="muted">{first!.step}</div>}
      {rest.length > 0 && <div className="muted">+{rest.length} more in Tasks</div>}
    </div>
  );
}

function AgentTitle({ lane, active }: { lane: Lane; active: boolean }) {
  return (
    <div className="agent-title">
      <h3>{NAME[lane]}</h3>
      {active && (
        <span className="on-task-chip">
          <i /> ON TASK
        </span>
      )}
      <div className="agent-role muted">{ROLE[lane]}</div>
    </div>
  );
}

/** Head portrait: a crop of the design's cutout, else a palette-swapped face, else the vector portrait. */
function AgentHead({ lane, active }: { lane: Lane; active: boolean }) {
  const { stem, crop, fallback } = AGENT_ART[lane];
  const cutout = ART[stem];
  const face = ART[fallback.stem];
  return (
    <div className={`agent-head head-${lane} ${active ? 'active' : ''}`} data-art={cutout ? 'design' : face ? 'image' : 'vector'}>
      {cutout ? (
        <div className="agent-head-frame">
          <img className="crop" src={cutout} alt={NAME[lane]} draggable={false} style={{ width: `${crop.width}%`, left: `${crop.left}%`, top: `${crop.top}%` }} />
        </div>
      ) : face ? (
        <div className="agent-head-frame">
          <img src={face} alt={NAME[lane]} draggable={false} />
          {fallback.tint && <div className="agent-tint" style={{ background: fallback.tint }} />}
        </div>
      ) : (
        <div style={{ ['--accent' as string]: VECTOR_ACCENT[lane] }}>
          <Portrait state={active ? 'working' : 'idle'} size={76} />
        </div>
      )}
    </div>
  );
}
