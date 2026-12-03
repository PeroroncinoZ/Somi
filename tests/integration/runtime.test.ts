import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import { installNetworkGuard } from '../../src/runtime/network-guard';
import { FakeDesktop, count, drain, openRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

function setup() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  return { dir, clock: new ManualClock('2026-01-20T17:00:00.000Z') };
}

/** Runs due work until the task reaches the given status (bounded). */
async function runUntil(rt: ReturnType<typeof openRuntime>, clock: ManualClock, taskId: string, status: string, maxMs = 30_000) {
  for (let t = 0; t <= maxMs; t += 250) {
    await rt.engine.runDueWork();
    if (taskStatus(rt, taskId) === status) return;
    clock.advance(250);
  }
  throw new Error(`task never reached ${status}; is ${taskStatus(rt, taskId)}`);
}

describe('task runtime persistence and recovery', () => {
  it('a chat message and its task survive a full runtime restart', async () => {
    const { dir, clock } = setup();
    const ids = sequentialIds();
    let rt = openRuntime(dir, clock, ids);
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    await rt.close();

    rt = openRuntime(dir, clock, ids);
    const snap = rt.engine.snapshot();
    expect(snap.messages.map((m) => [m.role, m.content.slice(0, 22)])).toEqual([
      ['user', 'Show a demo exam task'],
      ['somi', 'Starting a demo exam t'],
    ]);
    expect(snap.tasks).toHaveLength(1);
    expect(snap.tasks[0]!.id).toBe(taskId);
    expect(snap.tasks[0]!.steps).toHaveLength(5);
    await rt.close();
  });

  it('quit while waiting stops progress; restart resumes and completes exactly once', async () => {
    const { dir, clock } = setup();
    const ids = sequentialIds();
    let rt = openRuntime(dir, clock, ids);
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    await runUntil(rt, clock, taskId!, 'waiting_external');
    const waitingSnap = rt.engine.snapshot().tasks[0]!;
    expect(waitingSnap.nextCheckAt).not.toBeNull();
    await rt.close(); // Quit: local monitoring ends

    // While quit, a long time passes (laptop asleep / app closed).
    clock.advance(60 * 60 * 1000);

    rt = openRuntime(dir, clock, ids);
    expect(taskStatus(rt, taskId!)).toBe('waiting_external');
    rt.engine.start();
    // Overdue watch is processed once, not once per missed interval.
    const ran = await rt.engine.runDueWork();
    expect(ran).toBe(1);
    await drain(rt, clock);
    expect(taskStatus(rt, taskId!)).toBe('succeeded');
    expect(count(rt, 'SELECT COUNT(*) AS n FROM effects WHERE task_id = ?', taskId!)).toBe(1);
    expect(count(rt, 'SELECT COUNT(*) AS n FROM demo_calendar_events')).toBe(1);
    const awaitStep = rt.engine.snapshot().tasks[0]!.steps[1]!;
    expect(awaitStep.attempts).toBe(2); // initial wait + one overdue check
    await rt.close();
  });

  it('a step interrupted mid-execution is recovered on restart', async () => {
    const { dir, clock } = setup();
    const ids = sequentialIds();
    let rt = openRuntime(dir, clock, ids);
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    // Simulate a crash while the first step was running.
    rt.db.prepare(`UPDATE steps SET status = 'running', attempts = 1 WHERE task_id = ? AND idx = 0`).run(taskId!);
    rt.db.prepare(`UPDATE tasks SET status = 'running' WHERE id = ?`).run(taskId!);
    await rt.close();

    rt = openRuntime(dir, clock, ids);
    rt.engine.start();
    expect(rt.engine.repository.activityFor(taskId!).some((a) => a.kind === 'recovered')).toBe(true);
    await drain(rt, clock);
    expect(taskStatus(rt, taskId!)).toBe('succeeded');
    await rt.close();
  });

  it('a crash after provider success but before local confirmation reconciles without a duplicate', async () => {
    const { dir, clock } = setup();
    const ids = sequentialIds();
    let rt = openRuntime(dir, clock, ids);
    rt.engine.start();
    rt.calendar.crashAfterWrite = true;
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    // Run until the create step has attempted once and recorded an uncertain effect.
    for (let i = 0; i < 200 && count(rt, `SELECT COUNT(*) AS n FROM effects WHERE status = 'unknown'`) === 0; i++) {
      await rt.engine.runDueWork();
      clock.advance(250);
    }
    expect(count(rt, 'SELECT COUNT(*) AS n FROM demo_calendar_events')).toBe(1);
    expect(count(rt, `SELECT COUNT(*) AS n FROM effects WHERE status = 'unknown'`)).toBe(1);
    await rt.close();

    rt = openRuntime(dir, clock, ids);
    rt.engine.start();
    await drain(rt, clock);
    expect(taskStatus(rt, taskId!)).toBe('succeeded');
    expect(count(rt, 'SELECT COUNT(*) AS n FROM demo_calendar_events')).toBe(1);
    expect(count(rt, `SELECT COUNT(*) AS n FROM effects WHERE status = 'confirmed' AND reconciliation = 'confirmed_by_reconcile'`)).toBe(1);
    const receipt = rt.engine.snapshot().tasks[0]!.receipts[0]!;
    expect(receipt.mode).toBe('demo');
    expect(receipt.url).toBeUndefined();
    await rt.close();
  });

  it('cancel while waiting prevents every downstream step, even when the reply comes due', async () => {
    const { dir, clock } = setup();
    const rt = openRuntime(dir, clock);
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    await runUntil(rt, clock, taskId!, 'waiting_external');
    rt.engine.control(taskId!, 'cancel');
    await drain(rt, clock);
    expect(taskStatus(rt, taskId!)).toBe('cancelled');
    expect(count(rt, 'SELECT COUNT(*) AS n FROM effects')).toBe(0);
    const steps = rt.engine.snapshot().tasks[0]!.steps.map((s) => s.status);
    expect(steps.slice(1)).toEqual(['skipped', 'skipped', 'skipped', 'skipped']);
    expect(() => rt.engine.control(taskId!, 'resume')).toThrow();
    await rt.close();
  });

  it('pause stops progress until resume', async () => {
    const { dir, clock } = setup();
    const rt = openRuntime(dir, clock);
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    await rt.engine.runDueWork();
    rt.engine.control(taskId!, 'pause');
    const before = JSON.stringify(rt.engine.snapshot().tasks[0]!.steps);
    await drain(rt, clock, { maxMs: 30_000 });
    expect(taskStatus(rt, taskId!)).toBe('paused');
    expect(JSON.stringify(rt.engine.snapshot().tasks[0]!.steps)).toBe(before);
    rt.engine.control(taskId!, 'resume');
    await drain(rt, clock);
    expect(taskStatus(rt, taskId!)).toBe('succeeded');
    await rt.close();
  });

  it('a revoked grant blocks the write with a needs-input state and sends nothing', async () => {
    const { dir, clock } = setup();
    const rt = openRuntime(dir, clock);
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Show a demo exam task');
    rt.db.prepare(`UPDATE grants SET revoked_at = ? WHERE task_id = ?`).run(clock.now().toISOString(), taskId!);
    await runUntil(rt, clock, taskId!, 'waiting_user');
    const task = rt.engine.snapshot().tasks[0]!;
    expect(task.statusReason).toMatch(/No active permission/);
    expect(count(rt, 'SELECT COUNT(*) AS n FROM effects')).toBe(0);
    expect(count(rt, 'SELECT COUNT(*) AS n FROM demo_calendar_events')).toBe(0);
    expect(rt.engine.snapshot().characterState).toBe('needs-input');
    await rt.close();
  });

  it('demo mode completes without credentials and with zero network attempts', async () => {
    const guard = installNetworkGuard();
    try {
      const { dir, clock } = setup();
      const rt = openRuntime(dir, clock);
      rt.engine.start();
      const { taskId } = await rt.engine.handleChat('Show a demo exam task');
      await drain(rt, clock);
      expect(taskStatus(rt, taskId!)).toBe('succeeded');
      expect(guard.attempts).toEqual([]);
      const last = rt.engine.snapshot().messages.at(-1)!;
      expect(last.content).toMatch(/DEMO RECEIPT .* simulated; no real calendar was changed/);
      await rt.close();
    } finally {
      guard.restore();
    }
  });

  it('unrecognised requests get a truthful reply and create no task', async () => {
    const { dir, clock } = setup();
    const rt = openRuntime(dir, clock);
    const { taskId } = await rt.engine.handleChat('Post my homework answers to Ed');
    expect(taskId).toBeNull();
    expect(rt.engine.snapshot().tasks).toHaveLength(0);
    expect(rt.engine.snapshot().messages.at(-1)!.content).toMatch(/demo mode without a language model/);
    await rt.close();
  });

  it('desktop requests go through the bridge with validated, allowlisted input', async () => {
    const { dir, clock } = setup();
    const desktop = new FakeDesktop();
    const rt = openRuntime(dir, clock, sequentialIds(), desktop);
    rt.engine.start();
    await rt.engine.handleChat('Open example.com');
    await rt.engine.handleChat('open Calendar');
    await rt.engine.handleChat('open javascript:alert(1)');
    await rt.engine.handleChat('open Terminal');
    await drain(rt, clock, { maxMs: 2000 });
    expect(desktop.calls).toEqual([
      { tool: 'open_url', url: 'https://example.com/' },
      { tool: 'open_app', app: { name: 'Calendar', bundleId: 'com.apple.iCal', path: '/System/Applications/Calendar.app' } },
    ]);
    expect(rt.engine.snapshot().tasks.every((t) => t.status === 'succeeded')).toBe(true);
    await rt.close();
  });

  it('preferences persist and invalid patches are rejected', async () => {
    const { dir, clock } = setup();
    let rt = openRuntime(dir, clock);
    rt.engine.updatePreferences({ displayMode: 'compact', shortcut: 'CommandOrControl+Alt+S' });
    expect(() => rt.engine.updatePreferences({ displayMode: 'giant' })).toThrow();
    expect(() => rt.engine.updatePreferences({ secret: 'x' })).toThrow();
    await rt.close();
    rt = openRuntime(dir, clock);
    expect(rt.engine.snapshot().preferences).toMatchObject({ displayMode: 'compact', shortcut: 'CommandOrControl+Alt+S' });
    await rt.close();
  });

});
