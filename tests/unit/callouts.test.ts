import { describe, expect, it, vi } from 'vitest';
import { WORKERS } from '../../src/agents/workers';
import { CalloutController } from '../../src/main/callouts';
import type { CalloutTask } from '../../src/shared/callouts';
import type { CalloutShow } from '../../src/shared/ipc';
import type { DisplayMode, TaskStatus } from '../../src/shared/schemas';

const T1 = 'task_aaaaaaaa';
const T2 = 'task_bbbbbbbb';

function t(id: string, status: TaskStatus, opts: { code?: string; owner?: string } = {}): CalloutTask {
  const terminal = status === 'succeeded' || status === 'failed';
  return {
    id,
    title: `Task ${id}`,
    status,
    inputRequest: opts.code ? { code: opts.code } : null,
    steps: [{ owner: opts.owner ?? WORKERS.calendar.label, status: terminal ? 'succeeded' : 'running' }],
  };
}

function setup(mode: DisplayMode = 'companion') {
  const shown: CalloutShow[] = [];
  const surface = { show: vi.fn((p: CalloutShow) => void shown.push(p)), hide: vi.fn() };
  const timers: Array<() => void> = [];
  let displayMode = mode;
  const c = new CalloutController(surface, {
    now: () => '2026-12-01T12:00:00.000Z',
    displayMode: () => displayMode,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
  });
  return { c, surface, shown, timers, setMode: (m: DisplayMode) => (displayMode = m) };
}

describe('callouts', () => {
  it('the first snapshot is a baseline: nothing from before launch is announced', () => {
    const { c, surface } = setup();
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'waiting_user', { code: 'approval' })]);
    expect(surface.show).not.toHaveBeenCalled();
    expect(c.notices).toEqual([]);
  });

  it('announces a completed task exactly once, even when snapshots repeat', () => {
    const { c, shown } = setup();
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'running')]);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.events).toMatchObject([{ kind: 'done', taskId: T1, id: `${T1}:succeeded` }]);
    expect(c.unseenDone).toEqual([T1]);
  });

  it('a new input request on the same task is a new event (approval, then a Duo wait from Sera)', () => {
    const { c, shown } = setup();
    c.onSnapshot([t(T1, 'running', { owner: WORKERS.instinct.label })]);
    c.onSnapshot([t(T1, 'waiting_user', { code: 'approval', owner: WORKERS.instinct.label })]);
    c.onSnapshot([t(T1, 'waiting_user', { code: 'duo_wait', owner: WORKERS.instinct.label })]);
    expect(shown.map((s) => s.events[0]!.kind)).toEqual(['needs-you', 'duo']);
    expect(shown[1]!.events[0]!.agent).toBe('sera');
  });

  it('failures are called out; plain progress is not', () => {
    const { c, shown } = setup();
    c.onSnapshot([t(T1, 'queued')]);
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'waiting_external')]);
    expect(shown).toHaveLength(0);
    c.onSnapshot([t(T1, 'failed')]);
    expect(shown.map((s) => s.events[0]!.kind)).toEqual(['failed']);
  });

  it('several events in one snapshot become one banner', () => {
    const { c, shown } = setup();
    c.onSnapshot([t(T1, 'running'), t(T2, 'running')]);
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'failed')]);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.events.map((e) => e.taskId)).toEqual([T1, T2]);
  });

  it('Hidden mode shows no callout but keeps the chat notice', () => {
    const { c, surface } = setup('hidden');
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    expect(surface.show).not.toHaveBeenCalled();
    expect(c.notices.map((n) => n.taskId)).toEqual([T1]);
  });

  it('opening the task clears its notice and done state and hides the banner', () => {
    const { c, surface } = setup();
    c.onSnapshot([t(T1, 'running'), t(T2, 'running')]);
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'waiting_user', { code: 'approval' })]);
    c.open(T1);
    expect(surface.hide).toHaveBeenCalled();
    expect(c.notices.map((n) => n.taskId)).toEqual([T2]);
    expect(c.unseenDone).toEqual([]);
  });

  it('the banner hides itself after its display time; the notice stays', () => {
    const { c, surface, timers } = setup();
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    expect(timers).toHaveLength(1);
    timers[0]!();
    expect(surface.hide).toHaveBeenCalledTimes(1);
    expect(c.notices).toHaveLength(1);
  });

  it('bringing chat forward marks done tasks as seen', () => {
    const { c } = setup();
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    expect(c.chatOpened()).toBe(true);
    expect(c.unseenDone).toEqual([]);
    expect(c.chatOpened()).toBe(false);
  });
});
