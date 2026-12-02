import { describe, expect, it } from 'vitest';
import { WORKERS } from '../../src/agents/workers';
import { buildBoard } from '../../src/shared/board';
import type { ConnectionInfo, TaskStatus } from '../../src/shared/schemas';

type Step = { owner: string; status: string; title: string };
const step = (owner: string, status: string, title = 'step'): Step => ({ owner, status, title });
function task(id: string, status: TaskStatus, steps: Step[], updatedAt = '2026-12-02T10:00:00.000Z', code: string | null = null) {
  return { id, title: `Task ${id}`, status, updatedAt, nextCheckAt: null, inputRequest: code ? { code } : null, steps };
}
const conn = (id: string, mode: ConnectionInfo['mode']): ConnectionInfo => ({ id, label: id, mode, reason: '', capabilities: [] });
const base = { connections: [conn('muse-bridge', 'live'), conn('instinct', 'unconfigured')], characterState: 'working' };

describe('control board', () => {
  it('puts each active task on the part of Somi holding its current step', () => {
    const b = buildBoard({
      ...base,
      tasks: [
        task('task_sera0001', 'waiting_external', [step(WORKERS.instinct.label, 'succeeded'), step(WORKERS.instinct.label, 'waiting', 'Wait for Instinct')]),
        task('task_core0001', 'running', [step(WORKERS.academic.label, 'running', 'Check course sources')]),
      ],
    });
    expect(b.sera.active.map((t) => [t.taskId, t.step])).toEqual([['task_sera0001', 'Wait for Instinct']]);
    expect(b.core.active.map((t) => t.taskId)).toEqual(['task_core0001']);
    expect(b.seori.active).toEqual([]);
  });

  it('an approval waiting on a Muse dispatch shows Seori on task, needing you', () => {
    const b = buildBoard({ ...base, tasks: [task('task_seori001', 'waiting_user', [step(WORKERS.muse.label, 'waiting', 'Approve dispatch')], undefined, 'approval')] });
    expect(b.onTask).toEqual(['seori']);
    expect(b.seori.active[0]).toMatchObject({ status: 'waiting_user', inputCode: 'approval' });
  });

  it('lists lanes on task, most recently updated first', () => {
    const b = buildBoard({
      ...base,
      tasks: [
        task('task_a0000001', 'running', [step(WORKERS.muse.label, 'running')], '2026-12-02T10:00:00.000Z'),
        task('task_b0000001', 'running', [step(WORKERS.instinct.label, 'running')], '2026-12-02T10:05:00.000Z'),
        task('task_c0000001', 'running', [step(WORKERS.calendar.label, 'running')], '2026-12-02T09:00:00.000Z'),
      ],
    });
    expect(b.onTask).toEqual(['sera', 'seori', 'core']);
  });

  it('remembers each construct’s latest finished task, not anyone else’s', () => {
    const b = buildBoard({
      ...base,
      tasks: [
        task('task_old00001', 'succeeded', [step(WORKERS.instinct.label, 'succeeded')], '2026-12-01T08:00:00.000Z'),
        task('task_new00001', 'failed', [step(WORKERS.instinct.label, 'failed')], '2026-12-02T08:00:00.000Z'),
        task('task_demo0001', 'succeeded', [step(WORKERS.calendar.label, 'succeeded')], '2026-12-02T09:00:00.000Z'),
      ],
    });
    expect(b.sera.last).toMatchObject({ taskId: 'task_new00001', status: 'failed' });
    expect(b.seori.last).toBeNull();
    expect(b.onTask).toEqual([]);
  });

  it('carries each construct’s real connection state; planning shows on the core', () => {
    const b = buildBoard({ ...base, characterState: 'planning', tasks: [] });
    expect(b.seori.connection?.mode).toBe('live');
    expect(b.sera.connection?.mode).toBe('unconfigured');
    expect(b.core.planning).toBe(true);
  });
});
