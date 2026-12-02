import { describe, expect, it } from 'vitest';
import { TuckTracker, type TuckInput } from '../../src/main/tuck';

const MIN = 60_000;
const base: Omit<TuckInput, 'now'> = { idleSeconds: 5, minutes: 45, displayMode: 'companion', needsYou: false };

function run(t: TuckTracker, fromMin: number, toMin: number, over: Partial<TuckInput> = {}) {
  const out: Array<'tuck' | 'untuck'> = [];
  for (let m = fromMin; m <= toMin; m += 0.5) {
    const r = t.tick({ ...base, ...over, now: m * MIN });
    if (r) out.push(r);
  }
  return out;
}

describe('tuck away while the user works', () => {
  it('tucks only after the chosen minutes of continuous use', () => {
    const t = new TuckTracker();
    expect(run(t, 0, 44.5)).toEqual([]);
    expect(run(t, 45, 46)).toEqual(['tuck']);
    expect(t.tucked).toBe(true);
  });

  it('a 2-minute break brings Somi out and restarts the stretch', () => {
    const t = new TuckTracker();
    run(t, 0, 46);
    expect(t.tick({ ...base, now: 47 * MIN, idleSeconds: 130 })).toBe('untuck');
    expect(run(t, 48, 92)).toEqual([]); // a fresh 45 minutes is needed
    expect(run(t, 93, 94)).toEqual(['tuck']);
  });

  it('short pauses do not reset the stretch', () => {
    const t = new TuckTracker();
    run(t, 0, 20);
    t.tick({ ...base, now: 20.5 * MIN, idleSeconds: 90 });
    expect(run(t, 21, 46)).toEqual(['tuck']);
  });

  it('never tucks while a task needs the user, and comes out when one does', () => {
    const t = new TuckTracker();
    expect(run(t, 0, 60, { needsYou: true })).toEqual([]);
    const u = new TuckTracker();
    run(u, 0, 46);
    expect(u.tick({ ...base, now: 47 * MIN, needsYou: true })).toBe('untuck');
  });

  it('is off at 0 minutes and outside Companion mode', () => {
    expect(run(new TuckTracker(), 0, 200, { minutes: 0 })).toEqual([]);
    expect(run(new TuckTracker(), 0, 200, { displayMode: 'compact' })).toEqual([]);
    expect(run(new TuckTracker(), 0, 200, { displayMode: 'hidden' })).toEqual([]);
  });

  it('a click or callout releases it and starts a fresh stretch', () => {
    const t = new TuckTracker();
    run(t, 0, 46);
    expect(t.release(46 * MIN)).toBe(true);
    expect(run(t, 46.5, 90)).toEqual([]);
    expect(run(t, 91, 92)).toEqual(['tuck']);
    expect(new TuckTracker().release(0)).toBe(false);
  });
});
