import type { ReactNode } from 'react';
import { AgentHead } from './character/AgentHead';

export type Tail = 'left' | 'down-left' | 'down-right' | 'none';

/**
 * A comic speech bubble in the art's style (D-053): pale fill, thick
 * dark-purple outline, hard shadow, cut corners. Sera's bubbles carry her head
 * with the tail pointing at it; Somi's desktop bubbles point at the companion.
 */
export function SpeechBubble({
  speaker,
  tail,
  head = false,
  tags,
  onClose,
  children,
  testId,
  live = false,
}: {
  speaker: 'somi' | 'sera';
  tail: Tail;
  head?: boolean;
  tags?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
  testId?: string;
  live?: boolean;
}) {
  return (
    <div className={`sb sb-${speaker} tail-${tail}`} data-testid={testId} aria-live={live ? 'polite' : undefined}>
      {head && <AgentHead lane={speaker === 'sera' ? 'sera' : 'core'} active={false} size={46} className="sb-head" />}
      <div className="sb-shape">
        <div className="sb-body">
          <div className="sb-top">
            <span className="sb-name">{speaker === 'sera' ? 'Sera' : 'Somi'}</span>
            {tags}
            {onClose && (
              <button className="sb-close" onClick={onClose} aria-label="Dismiss" title="Dismiss" tabIndex={-1}>
                ×
              </button>
            )}
          </div>
          {children}
        </div>
        {tail !== 'none' && <div className="sb-tail" aria-hidden="true" />}
      </div>
    </div>
  );
}

export interface HeadsUpContent {
  title: string;
  details: string;
  source: string | null;
  hiddenNote: string | null;
  time: string;
  demo: boolean;
}

/**
 * A Sera heads-up (D-052) as her speech bubble. The text is Instinct's,
 * untrusted and shown as-is; Somi never acts on it. `compact` clamps it for
 * the desktop; the chat shows it in full.
 */
export function HeadsUpBubble({ item, compact, onClose, testId }: { item: HeadsUpContent; compact: boolean; onClose?: () => void; testId?: string }) {
  const title = item.title || item.hiddenNote || 'Heads-up';
  return (
    <SpeechBubble
      speaker="sera"
      tail="left"
      head
      onClose={onClose}
      testId={testId}
      tags={
        <>
          {item.demo && <span className="sb-tag sb-tag-demo">DEMO</span>}
          <span className="sb-tag sb-tag-untrusted" title="Text from Instinct, shown as-is. Somi doesn't act on it.">
            UNTRUSTED
          </span>
        </>
      }
    >
      <div className={`sb-text ${compact ? 'compact' : ''}`}>
        <div className="sb-title">{title}</div>
        {item.details && <div className="sb-details">{item.details}</div>}
        {item.title && item.hiddenNote && <div className="sb-muted">{item.hiddenNote}</div>}
      </div>
      {(item.time || item.source) && (
        <div className="sb-foot">
          {item.time && <span>{item.time}</span>}
          {item.source && (
            <a href={item.source} target="_blank" rel="noreferrer" title={item.source}>
              source ↗
            </a>
          )}
        </div>
      )}
    </SpeechBubble>
  );
}
