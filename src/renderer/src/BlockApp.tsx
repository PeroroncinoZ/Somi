import { useEffect, useRef, useState } from 'react';
import { ART } from './character/art';
import { Portrait } from './Portrait';
import { useAppState } from './useAppState';
import type { BlockView } from '../../shared/focus';

const REASON_MAX = 200;
const WHY: Record<string, string> = {
  always: 'always blocked',
  limit: 'daily limit reached',
  schedule: 'blocked right now',
  session: 'focus session',
};

/**
 * The focus guard's blocking screen (D-074). Main lays this window exactly
 * over the browser's front window, above full-screen apps, without taking
 * focus; it hides as soon as the browser isn't in front or the tab moves to
 * an allowed site. Typing a reason makes it focusable for that moment only.
 */
export function BlockApp() {
  const app = useAppState();
  const block = app?.shell.focus.block ?? null;
  if (!block) return null;
  // A new block (another site, or the next time) starts fresh.
  return <BlockScreen key={`${block.label}|${block.line}`} block={block} note={app?.shell.focus.blockNote ?? null} />;
}

function BlockScreen({ block, note }: { block: BlockView; note: string | null }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (asking) inputRef.current?.focus();
  }, [asking]);

  const art = ART['face-smug'] ?? ART['capri-cutout'] ?? null;

  async function act(action: Parameters<typeof window.somi.focusBlock>[0]) {
    setBusy(true);
    await window.somi.focusBlock(action);
    setBusy(false);
  }

  return (
    <div className="block-root" data-testid="focus-block">
      <div className="block-card" role="alertdialog" aria-labelledby="block-line" aria-describedby="block-site">
        <div className="block-art">{art ? <img src={art} alt="" draggable={false} /> : <Portrait state="needs-input" size={140} />}</div>
        <div className="block-body">
          <div className="block-site" id="block-site">
            {block.label} · {WHY[block.reason] ?? 'blocked'}
          </div>
          <p className="block-line" id="block-line">
            {block.line}
          </p>
          {!asking ? (
            <div className="block-actions">
              <button className="primary" disabled={busy} onClick={() => void act({ action: 'close_tab' })} data-testid="block-close">
                Close tab
              </button>
              <button disabled={busy || block.snoozesLeft === 0} onClick={() => void act({ action: 'snooze' })} data-testid="block-snooze" title={block.snoozesLeft === 0 ? 'None left today' : undefined}>
                5 more minutes ({block.snoozesLeft} left)
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setAsking(true);
                  void window.somi.focusBlock({ action: 'type' });
                }}
                data-testid="block-school"
              >
                I need it for school
              </button>
            </div>
          ) : (
            <form
              className="block-reason"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim()) void act({ action: 'school', reason: reason.trim() });
              }}
            >
              <input
                ref={inputRef}
                value={reason}
                maxLength={REASON_MAX}
                placeholder="What do you need it for?"
                aria-label="What do you need it for?"
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setAsking(false);
                }}
              />
              <span className="muted">{REASON_MAX - reason.length}</span>
              <button className="primary" type="submit" disabled={busy || !reason.trim()}>
                Unlock 15 min
              </button>
              <button type="button" onClick={() => setAsking(false)}>
                Back
              </button>
            </form>
          )}
          {note && (
            <div className="block-note" role="status">
              {note}
            </div>
          )}
          <div className="block-hint muted">Switch apps any time; Somi only covers this window.</div>
        </div>
      </div>
    </div>
  );
}
