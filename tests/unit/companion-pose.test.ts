import { describe, expect, it } from 'vitest';
import { nearestSide, peekBounds, PEEK_SIZE } from '../../src/main/peek';
import { derivePose, resolvePose } from '../../src/renderer/src/character/pose';
import { effectiveReducedMotion } from '../../src/renderer/src/character/useReducedMotion';
import { CharacterState } from '../../src/shared/schemas';

const ALL = CharacterState.options;

describe('free-standing character poses', () => {
  it('big moments switch to the reach pose; everything else stands', () => {
    expect(derivePose('needs-input', 'wide', false)).toMatchObject({ kind: 'reach', frames: ['intro-grab'], motion: 'hop', aura: 'pink' });
    const done = derivePose('idle', 'smug', false);
    expect(done.kind).toBe('reach');
    expect(done.frames.at(-1)).toBe('intro-happy'); // wave, then hold happy
    expect(done.loop).toBe(false);
    for (const s of ['idle', 'planning', 'working', 'waiting', 'error'] as const) {
      expect(derivePose(s, s === 'idle' ? 'calm' : 'look', false).frames).toEqual(['capri-cutout']);
    }
  });

  it('standing states are told apart by motion and glow', () => {
    const motions = (['idle', 'planning', 'working', 'waiting', 'error'] as const).map((s) => derivePose(s, 'look', false).motion);
    expect(new Set(motions).size).toBe(motions.length);
    expect(derivePose('working', 'many', false).aura).toBe('constructs');
  });

  it('Reduced Motion: one still frame and no motion, in every state', () => {
    for (const s of ALL) {
      for (const e of ['calm', 'smug', 'look', 'many'] as const) {
        const p = derivePose(s, e, true);
        expect(p.frames).toHaveLength(1);
        expect(p.motion).toBe('none');
        expect(p.loop).toBe(false);
      }
    }
    expect(derivePose('idle', 'smug', true).frames).toEqual(['intro-happy']);
  });

  it('the in-app setting reduces motion even when macOS does not', () => {
    expect(effectiveReducedMotion(true, false)).toBe(true);
    expect(effectiveReducedMotion(false, true)).toBe(true);
    expect(effectiveReducedMotion(false, false)).toBe(false);
    expect(effectiveReducedMotion(undefined, false)).toBe(false);
  });

  it('missing reach art falls back to standing; no art at all → vector portrait', () => {
    const pose = derivePose('needs-input', 'wide', false);
    expect(resolvePose(pose, { 'capri-cutout': '/c.png' })).toMatchObject({ pose: { kind: 'stand' }, urls: ['/c.png'] });
    expect(resolvePose(pose, {})).toBeNull();
    expect(resolvePose(pose, { 'intro-grab': '/g.png' })).toMatchObject({ pose: { kind: 'reach' }, urls: ['/g.png'] });
  });
});

describe('peeking from the screen edge', () => {
  const area = { x: 0, y: 25, width: 1440, height: 875 };

  it('snaps to the nearest left or right edge, including on a second display', () => {
    expect(nearestSide(300, area)).toBe('left');
    expect(nearestSide(1100, area)).toBe('right');
    const second = { x: 1440, y: 0, width: 1920, height: 1080 };
    expect(nearestSide(1600, second)).toBe('left');
    expect(peekBounds('left', second, 500)).toEqual({ x: 1440, y: 500 - PEEK_SIZE.height / 2, ...PEEK_SIZE });
  });

  it('sits flush against the edge and stays fully on screen vertically', () => {
    expect(peekBounds('right', area, 400).x).toBe(1440 - PEEK_SIZE.width);
    expect(peekBounds('right', area, -500).y).toBe(25);
    expect(peekBounds('left', area, 5000).y).toBe(25 + 875 - PEEK_SIZE.height);
  });
});

import { IDLE_ACTIONS, blinkGapMs, idleActionsEnabled, idleGapMs, lookAngle, pickIdleAction, type IdleAction } from '../../src/renderer/src/character/idle';

describe('idle life', () => {
  it('idle actions run only while idle (not done, not working) and never under Reduced Motion', () => {
    expect(idleActionsEnabled('idle', 'calm', false)).toBe(true);
    expect(idleActionsEnabled('idle', 'calm', true)).toBe(false);
    expect(idleActionsEnabled('idle', 'smug', false)).toBe(false);
    for (const s of ALL.filter((x) => x !== 'idle')) expect(idleActionsEnabled(s, 'look', false)).toBe(false);
  });

  it('never repeats an action back to back, and every action can come up', () => {
    const seen = new Set<IdleAction>();
    let prev: IdleAction | null = null;
    for (let i = 0; i < 200; i++) {
      const next = pickIdleAction(prev, (i * 0.137) % 1);
      expect(next).not.toBe(prev);
      seen.add(next);
      prev = next;
    }
    expect([...seen].sort()).toEqual(Object.keys(IDLE_ACTIONS).sort());
    expect(pickIdleAction('wave', 0.9999)).not.toBe('wave');
  });

  it('keeps gaps between actions and blinks in a natural range', () => {
    expect(idleGapMs(0)).toBe(6000);
    expect(idleGapMs(0.9999)).toBeLessThanOrEqual(14000);
    expect(blinkGapMs(0)).toBe(2200);
    expect(blinkGapMs(0.9999)).toBeLessThanOrEqual(6500);
  });

  it('turns the head toward a nearby pointer, within limits', () => {
    expect(lookAngle(0, 0)).toBe(0);
    expect(lookAngle(140, 0)).toBe(2);
    expect(lookAngle(-5000, 0)).toBe(0); // far away: looks ahead
    expect(lookAngle(800, 0)).toBe(7);
    expect(lookAngle(-800, 100)).toBe(-7);
  });
});

import { dashSpan } from '../../src/main/peek';
import { isPointerNear } from '../../src/renderer/src/character/idle';
import { DOUBLE_CLICK_MS, makeClickSorter } from '../../src/renderer/src/character/useDragMove';

describe('companion interaction', () => {
  function sorter(withDouble = true) {
    const calls: string[] = [];
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
    const click = makeClickSorter(
      () => calls.push('click'),
      withDouble ? () => calls.push('double') : undefined,
      { set: (fn, ms) => timers.push({ fn, ms, cleared: false }) - 1, clear: (h) => void (timers[h as number]!.cleared = true) },
    );
    const flush = () => timers.filter((t) => !t.cleared).forEach((t) => ((t.cleared = true), t.fn()));
    return { click, calls, timers, flush };
  }

  it('a single click opens chat only after the double-click window passes', () => {
    const s = sorter();
    s.click();
    expect(s.calls).toEqual([]);
    expect(s.timers[0]!.ms).toBe(DOUBLE_CLICK_MS);
    s.flush();
    expect(s.calls).toEqual(['click']);
  });

  it('a double click fires only the double-click action, never the single click', () => {
    const s = sorter();
    s.click();
    s.click();
    s.flush();
    expect(s.calls).toEqual(['double']);
  });

  it('without a double-click action, clicks fire immediately', () => {
    const s = sorter(false);
    s.click();
    expect(s.calls).toEqual(['click']);
  });

  it('the status label shows only when the pointer is near the companion', () => {
    // 260×360 window; offsets are from (centre x, 25 % height), as main sends them.
    expect(isPointerNear(0, 0, 260, 360)).toBe(true);
    expect(isPointerNear(180, 0, 260, 360)).toBe(true); // just outside the right edge
    expect(isPointerNear(260, 0, 260, 360)).toBe(false);
    expect(isPointerNear(0, 400, 260, 360)).toBe(false); // well below
    expect(isPointerNear(0, -150, 260, 360)).toBe(true); // just above the top
  });

  it('the dash spans from where Somi stands to the edge spot, on either side', () => {
    const start = { x: 800, y: 500, width: 260, height: 360 };
    const right = dashSpan(start, { x: 1320, y: 605, width: 120, height: 150 });
    expect(right.bounds).toEqual({ x: 800, y: 500, width: 640, height: 360 });
    expect([right.offsetX, right.targetX]).toEqual([0, 520]);
    const left = dashSpan(start, { x: 0, y: 605, width: 120, height: 150 });
    expect(left.bounds).toEqual({ x: 0, y: 500, width: 1060, height: 360 });
    expect([left.offsetX, left.targetX]).toEqual([800, 0]);
    // Already at the edge: the span is just the companion itself.
    const near = dashSpan({ x: 1180, y: 500, width: 260, height: 360 }, { x: 1320, y: 605, width: 120, height: 150 });
    expect(near.bounds.width).toBe(260);
  });
});
