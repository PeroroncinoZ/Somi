/**
 * What the desktop speech bubbles show (D-053), picked from the chat timeline.
 *
 * - Live lines (a task working, waiting, or needing your OK, and "Thinking…")
 *   stay up while that state is real.
 * - Somi's latest reply or result shows for BUBBLE_SHOW_MS after it arrives,
 *   or for as long as the type-here bubble is open, unless dismissed.
 * - A reply older than your latest message is not shown (it would answer
 *   the wrong thing).
 * Sera's heads-ups come from the callout queue, not from here.
 */
import type { TimelineItem } from './chat-timeline';

export const BUBBLE_SHOW_MS = 20_000;
const MAX_BUBBLES = 3;

export type BubbleItem = Extract<TimelineItem, { kind: 'message' | 'working' | 'thinking' }>;

export interface BubbleOptions {
  now: number;
  composing: boolean;
  dismissed: ReadonlySet<string>;
}

export function pickBubbles(timeline: readonly TimelineItem[], opts: BubbleOptions): BubbleItem[] {
  let lastUser = -1;
  let lastReply = -1;
  timeline.forEach((item, i) => {
    if (item.kind !== 'message') return;
    if (item.role === 'user') lastUser = i;
    else if (item.role === 'somi') lastReply = i;
  });

  const picked: BubbleItem[] = [];
  timeline.forEach((item, i) => {
    if (opts.dismissed.has(item.key)) return;
    if (item.kind === 'working' || item.kind === 'thinking') picked.push(item);
    else if (item.kind === 'message' && i === lastReply && lastReply > lastUser) {
      const fresh = opts.now - Date.parse(item.at) < BUBBLE_SHOW_MS;
      if (fresh || opts.composing) picked.push(item);
    }
  });
  return picked.slice(-MAX_BUBBLES);
}
