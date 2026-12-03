import { describe, expect, it } from 'vitest';
import { bubbleBounds, BUBBLE_MIN_HEIGHT, BUBBLE_WIDTH } from '../../src/main/bubble-layout';
import { BUBBLE_SHOW_MS, pickBubbles } from '../../src/shared/bubbles';
import type { TimelineItem } from '../../src/shared/chat-timeline';

const T0 = Date.parse('2026-12-02T10:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const user = (key: string, ms: number): TimelineItem => ({ kind: 'message', key, role: 'user', text: 'hi', taskId: null, at: at(ms) });
const reply = (key: string, ms: number): TimelineItem => ({ kind: 'message', key, role: 'somi', text: 'Done!', taskId: null, at: at(ms) });
const working = (key: string): TimelineItem => ({ kind: 'working', key, taskId: 'task_a0000001', status: 'Working on it…', detail: 'x', needsYou: false });
const none = new Set<string>();

describe('speech bubbles: what shows', () => {
  it("shows Somi's reply for a while after it arrives, then lets it go", () => {
    const t = [user('u1', 0), reply('r1', 1000)];
    expect(pickBubbles(t, { now: T0 + 2000, composing: false, dismissed: none }).map((i) => i.key)).toEqual(['r1']);
    expect(pickBubbles(t, { now: T0 + 1000 + BUBBLE_SHOW_MS + 1, composing: false, dismissed: none })).toEqual([]);
    // With the type-here bubble open, the last reply stays for context.
    expect(pickBubbles(t, { now: T0 + 10 * BUBBLE_SHOW_MS, composing: true, dismissed: none }).map((i) => i.key)).toEqual(['r1']);
  });

  it('never shows a reply older than your latest message (it would answer the wrong thing)', () => {
    const t = [user('u1', 0), reply('r1', 1000), user('u2', 2000), { kind: 'thinking', key: 'thinking' } as TimelineItem];
    expect(pickBubbles(t, { now: T0 + 2500, composing: true, dismissed: none }).map((i) => i.key)).toEqual(['thinking']);
  });

  it('keeps live lines while their state is real, and honours dismissal', () => {
    const t = [user('u1', 0), working('w1'), reply('r0', -BUBBLE_SHOW_MS * 5)];
    expect(pickBubbles(t, { now: T0 + 10 * BUBBLE_SHOW_MS, composing: false, dismissed: none }).map((i) => i.key)).toEqual(['w1']);
    const fresh = [user('u1', 0), reply('r1', 500)];
    expect(pickBubbles(fresh, { now: T0 + 600, composing: false, dismissed: new Set(['r1']) })).toEqual([]);
  });
});

describe('speech bubbles: where the window goes', () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 };

  it('sits on the roomier side of Somi, bottom near the head, inside the work area', () => {
    const right = bubbleBounds({ x: 1150, y: 500, width: 260, height: 360 }, area, 200, false);
    expect(right.side).toBe('left');
    expect(right.bounds.x + right.bounds.width).toBeLessThanOrEqual(1150 + 260 / 2);
    expect(right.bounds.y + right.bounds.height).toBe(Math.round(500 + 360 * 0.3));
    const left = bubbleBounds({ x: 20, y: 500, width: 260, height: 360 }, area, 200, false);
    expect(left.side).toBe('right');
    expect(left.bounds.x).toBeGreaterThanOrEqual(20 + 260 / 2);
  });

  it('clamps to the screen: tall bubbles near the top, and a peeking Somi at the edge', () => {
    const top = bubbleBounds({ x: 1150, y: 30, width: 260, height: 360 }, area, 400, false);
    expect(top.bounds.y).toBe(area.y);
    const peek = bubbleBounds({ x: 1440 - 120, y: 400, width: 120, height: 150 }, area, 0, true);
    expect(peek.bounds).toMatchObject({ width: BUBBLE_WIDTH, height: BUBBLE_MIN_HEIGHT });
    expect(peek.bounds.x + peek.bounds.width).toBeLessThanOrEqual(1440);
  });
});
