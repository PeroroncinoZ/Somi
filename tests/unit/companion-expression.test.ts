import { describe, expect, it } from 'vitest';
import { WORKERS } from '../../src/agents/workers';
import { activeConstructs, deriveExpression, workerOfOwner, type TaskLike } from '../../src/shared/expression';
import type { CharacterState, TaskStatus } from '../../src/shared/schemas';

const task = (id: string, status: TaskStatus, owner: string, stepStatus = 'running'): TaskLike => ({
  id,
  status,
  steps: [
    { owner: WORKERS.academic.label, status: 'succeeded' },
    { owner, status: stepStatus },
  ],
});

describe('character state → expression', () => {
  it.each<[CharacterState, string]>([
    ['idle', 'calm'],
    ['planning', 'look'],
    ['working', 'look'],
    ['waiting', 'aside'],
    ['needs-input', 'wide'],
    ['error', 'error'],
    ['speaking', 'speaking'],
    ['listening', 'listening'],
  ])('%s → %s', (characterState, expected) => {
    expect(deriveExpression({ characterState, tasks: [], unseenDone: [] })).toBe(expected);
  });

  it('working shows many eyes only when two different workers are active', () => {
    const one = [task('task_aaaaaaaa', 'running', WORKERS.calendar.label), task('task_bbbbbbbb', 'queued', WORKERS.calendar.label)];
    expect(deriveExpression({ characterState: 'working', tasks: one, unseenDone: [] })).toBe('look');
    const two = [task('task_aaaaaaaa', 'running', WORKERS.calendar.label), task('task_bbbbbbbb', 'waiting_external', WORKERS.instinct.label, 'waiting')];
    expect(deriveExpression({ characterState: 'working', tasks: two, unseenDone: [] })).toBe('many');
  });

  it('idle is smug only while a succeeded task is still unseen', () => {
    const done = task('task_aaaaaaaa', 'succeeded', WORKERS.calendar.label, 'succeeded');
    expect(deriveExpression({ characterState: 'idle', tasks: [done], unseenDone: ['task_aaaaaaaa'] })).toBe('smug');
    expect(deriveExpression({ characterState: 'idle', tasks: [done], unseenDone: [] })).toBe('calm');
    // A stale id (task gone or not succeeded) never keeps the done face up.
    expect(deriveExpression({ characterState: 'idle', tasks: [], unseenDone: ['task_aaaaaaaa'] })).toBe('calm');
  });

  it('a pending need for input outranks an unseen success', () => {
    const done = task('task_aaaaaaaa', 'succeeded', WORKERS.calendar.label, 'succeeded');
    expect(deriveExpression({ characterState: 'needs-input', tasks: [done], unseenDone: ['task_aaaaaaaa'] })).toBe('wide');
  });
});

describe('Seori / Sera surfacing', () => {
  it('surfaces the construct whose task is active at its current step', () => {
    expect(activeConstructs([task('task_aaaaaaaa', 'waiting_external', WORKERS.muse.label, 'waiting')])).toEqual(['seori']);
    expect(activeConstructs([task('task_aaaaaaaa', 'waiting_user', WORKERS.instinct.label, 'waiting')])).toEqual(['sera']);
    expect(
      activeConstructs([task('task_aaaaaaaa', 'running', WORKERS.instinct.label), task('task_bbbbbbbb', 'running', WORKERS.muse.label)]),
    ).toEqual(['seori', 'sera']);
  });

  it('does not surface for paused, finished, or non-agent tasks', () => {
    expect(activeConstructs([task('task_aaaaaaaa', 'paused', WORKERS.muse.label, 'pending')])).toEqual([]);
    expect(activeConstructs([task('task_aaaaaaaa', 'succeeded', WORKERS.instinct.label, 'succeeded')])).toEqual([]);
    expect(activeConstructs([task('task_aaaaaaaa', 'running', WORKERS.calendar.label)])).toEqual([]);
  });

  it('owner labels stay in sync with the worker registry', () => {
    expect(workerOfOwner(WORKERS.muse.label)).toBe('muse');
    expect(workerOfOwner(WORKERS.instinct.label)).toBe('instinct');
    for (const id of ['academic', 'calendar', 'desktop'] as const) expect(workerOfOwner(WORKERS[id].label)).toBe('other');
  });
});
