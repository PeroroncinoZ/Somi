import { describe, expect, it } from 'vitest';
import { canTransition } from '../../src/runtime/state-machine';
import { TaskStatus } from '../../src/shared/schemas';

describe('task state machine', () => {
  it('terminal states cannot move', () => {
    for (const from of ['succeeded', 'failed', 'cancelled'] as const) {
      for (const to of TaskStatus.options) if (to !== from) expect(canTransition(from, to)).toBe(false);
    }
  });
  it('paused only resumes to queued or is cancelled', () => {
    expect(canTransition('paused', 'queued')).toBe(true);
    expect(canTransition('paused', 'cancelled')).toBe(true);
    expect(canTransition('paused', 'running')).toBe(false);
    expect(canTransition('paused', 'succeeded')).toBe(false);
  });
  it('waiting_user returns to queued, never straight to running', () => {
    expect(canTransition('waiting_user', 'queued')).toBe(true);
    expect(canTransition('waiting_user', 'running')).toBe(false);
  });
  it('queued cannot skip to waiting_external', () => {
    expect(canTransition('queued', 'waiting_external')).toBe(false);
  });
});
