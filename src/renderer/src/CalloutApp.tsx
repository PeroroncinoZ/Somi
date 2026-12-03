import type { CalloutEvent, CharacterState } from '../../shared/schemas';
import type { HeadsUpView } from '../../shared/heads-up';
import { ART } from './character/art';
import { cutinArt, type CutinKind } from './character/art-map';
import { CONSTRUCT_NAME } from './character/FaceCard';
import { useReducedMotion } from './character/useReducedMotion';
import { useAppState } from './useAppState';
import { Portrait } from './Portrait';

const HEADLINE: Record<CutinKind, string> = {
  done: 'Done',
  'needs-you': 'Needs you',
  duo: 'Waiting for Duo',
  failed: 'Failed',
  many: 'Updates',
};

const VECTOR_STATE: Record<CutinKind, CharacterState> = {
  done: 'idle',
  'needs-you': 'needs-input',
  duo: 'needs-input',
  failed: 'error',
  many: 'working',
};

function detail(e: CalloutEvent): string {
  if (e.kind === 'duo') return `${e.agent ? CONSTRUCT_NAME[e.agent] : 'Somi'} is waiting for your Duo approval · ${e.title}`;
  return e.title;
}

/**
 * The cut-in banner window. It is never focusable (main creates it with
 * focusable: false); clicking opens the task in chat. Keyboard users get the
 * same events as notices in the chat window.
 */
export function CalloutApp() {
  const app = useAppState();
  const reduced = useReducedMotion(app?.snapshot?.preferences.reduceMotion);
  const show = app?.shell.callout ?? null;
  const seq = show?.seq ?? 0;

  if (show?.headsUp) return <HeadsUpBubble key={seq} item={show.headsUp} reduced={reduced} />;
  const events = show?.events ?? [];
  const first = events[0];
  if (!first) return null;
  const kind: CutinKind = events.length > 1 ? 'many' : first.kind;
  const url = cutinArt(ART, kind);
  const agent = events.length === 1 ? first.agent : null;

  return (
    <div key={seq} className={`callout callout-${kind} ${reduced ? 'still' : ''}`} data-testid="callout" data-kind={kind} data-task-id={first.taskId}>
      <button className="callout-art" onClick={() => void window.somi.openTask(first.taskId)} tabIndex={-1} aria-label="Open task">
        {url ? <img src={url} alt="" draggable={false} /> : <Portrait state={VECTOR_STATE[kind]} size={72} />}
      </button>
      <div className="callout-body">
        <div className="callout-head">
          <span className="callout-kind">{HEADLINE[kind]}</span>
          {agent && <span className={`construct-tag construct-${agent}`}>{CONSTRUCT_NAME[agent]}</span>}
          <button className="callout-close" onClick={() => void window.somi.dismissCallout(null)} aria-label="Dismiss" title="Dismiss">
            ×
          </button>
        </div>
        {events.length === 1 ? (
          <button className="callout-open" onClick={() => void window.somi.openTask(first.taskId)} data-testid="callout-open">
            <span className="callout-title">{detail(first)}</span>
            <span className="callout-cta">Open ›</span>
          </button>
        ) : (
          <ul className="callout-list">
            {events.slice(0, 3).map((e) => (
              <li key={e.id}>
                <button className="callout-open" onClick={() => void window.somi.openTask(e.taskId)} data-testid="callout-open">
                  <span className={`notice-kind kind-${e.kind}`}>{HEADLINE[e.kind]}</span>
                  <span className="callout-title">{e.title}</span>
                </button>
              </li>
            ))}
            {events.length > 3 && <li className="muted">+{events.length - 3} more in Tasks</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

/** A Sera heads-up (D-052): untrusted text from Instinct, shown as Somi's speech bubble. Never focusable; a click opens chat. */
function HeadsUpBubble({ item, reduced }: { item: HeadsUpView; reduced: boolean }) {
  const line = item.details || item.hiddenNote || '';
  return (
    <div className={`callout callout-heads-up ${reduced ? 'still' : ''}`} data-testid="callout" data-kind="heads-up" data-heads-up={item.id}>
      <div className="callout-body">
        <div className="callout-head">
          <span className="callout-kind">Sera says</span>
          <span className="construct-tag construct-sera">{item.demo ? 'DEMO' : 'Heads-up'}</span>
          <button className="callout-close" onClick={() => void window.somi.dismissCallout(null)} aria-label="Dismiss" title="Dismiss">
            ×
          </button>
        </div>
        <button className="callout-open" onClick={() => void window.somi.openChat()} data-testid="callout-open">
          <span className="callout-title">{item.title || item.hiddenNote || 'Heads-up'}</span>
          {line && <span className="heads-up-line">{line.length > 140 ? `${line.slice(0, 139)}…` : line}</span>}
        </button>
      </div>
    </div>
  );
}

