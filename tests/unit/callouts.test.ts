import { describe, expect, it, vi } from 'vitest';
import { WORKERS } from '../../src/agents/workers';
import { CalloutController, UNSEEN_DONE_MS } from '../../src/main/callouts';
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
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const onChange = vi.fn();
  let displayMode = mode;
  const c = new CalloutController(surface, {
    now: () => '2026-12-01T12:00:00.000Z',
    displayMode: () => displayMode,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
    onChange,
  });
  return { c, surface, shown, timers, onChange, setMode: (m: DisplayMode) => (displayMode = m) };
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
    const banner = timers.filter((x) => x.ms === 8000);
    expect(banner).toHaveLength(1);
    banner[0]!.fn();
    expect(surface.hide).toHaveBeenCalledTimes(1);
    expect(c.notices).toHaveLength(1);
  });

  it('Somi drops its "done" face 10 s after a task finishes, even if it was never opened; the notice stays', () => {
    const { c, timers, onChange } = setup();
    c.onSnapshot([t(T1, 'running'), t(T2, 'running')]);
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'running')]);
    c.onSnapshot([t(T1, 'succeeded'), t(T2, 'succeeded')]);
    expect(c.unseenDone).toEqual([T1, T2]);
    const faces = timers.filter((x) => x.ms === UNSEEN_DONE_MS);
    expect(faces).toHaveLength(2);
    faces[0]!.fn();
    expect(c.unseenDone).toEqual([T2]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(c.notices.map((n) => n.taskId)).toEqual([T2, T1]);
    faces[1]!.fn();
    expect(c.unseenDone).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('an expired "done" face for a task already opened changes nothing', () => {
    const { c, timers, onChange } = setup();
    c.onSnapshot([t(T1, 'running')]);
    c.onSnapshot([t(T1, 'succeeded')]);
    c.open(T1);
    timers.find((x) => x.ms === UNSEEN_DONE_MS)!.fn();
    expect(c.unseenDone).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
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
