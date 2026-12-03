import { afterEach, describe, expect, it } from 'vitest';
import { tierFor } from '../../src/agents/capabilities';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { DEFAULT_PREFERENCES } from '../../src/shared/schemas';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeModel, oneStep } from '../fake-model';
import { openLiveRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const SETTINGS = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, museEmail: 'muse@muse.example', senderEmail: 'me@example.com' };

function setup() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-02T18:00:00.000Z');
  const google = new FakeGoogle();
  const model = new FakeModel();
  const rt = openLiveRuntime(dir, clock, google, sequentialIds(), new FakeMessages(), model);
  rt.engine.updatePreferences({ muse: SETTINGS, instinct: { doorbell: 'imessage', handle: '+15550100199' }, askBefore: 'never' });
  rt.engine.start();
  return { clock, google, model, rt };
}

async function until(rt: Runtime, clock: ManualClock, pred: () => boolean, maxMs = 15 * 60_000, stepMs = 5_000): Promise<void> {
  for (let t = 0; t <= maxMs; t += stepMs) {
    await rt.engine.runDueWork();
    if (pred()) return;
    clock.advance(stepMs);
  }
  throw new Error('condition not reached');
}
const task = (rt: Runtime, id: string) => rt.engine.snapshot().tasks.find((t) => t.id === id)!;
const grantSources = (rt: Runtime, id: string) => (rt.db.prepare('SELECT source FROM grants WHERE task_id = ? ORDER BY created_at').all(id) as { source: string }[]).map((g) => g.source);

describe('"Run tasks without asking me" (askBefore: never, D-051)', () => {
  it('the policy turns every known capability into auto, even writes the model calls external; unknown stays refused', () => {
    const never = { ...DEFAULT_PREFERENCES, askBefore: 'never' as const };
    const step = (capability: string, effect: 'read' | 'write_own' | 'write_external', reason: string | null = null) =>
      tierFor({ agent: 'instinct', capability, instruction: 'x', effect, needs_user_reason: reason }, never);
    expect(step('act', 'write_external')).toBe('auto');
    expect(step('read', 'write_external', 'This posts publicly')).toBe('auto');
    expect(step('post_to_ed', 'write_external')).toBe('ask'); // unknown capabilities never become auto (and the planner refuses them)
    expect(tierFor({ agent: 'instinct', capability: 'act', instruction: 'x', effect: 'write_external', needs_user_reason: null }, DEFAULT_PREFERENCES)).toBe('ask');
  });

  it('an action step runs with no approval card; history records policy:never_ask', async () => {
    const s = setup();
    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'act', 'Post "thanks!" on the Ed thread.', 'write_external')));
    const { taskId } = await s.rt.engine.handleChat('reply thanks on ed');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId!) === 'waiting_external');
    expect(task(s.rt, taskId!).policy).toBe('policy:never_ask');
    expect(s.google.rows).toHaveLength(1);
    expect(s.rt.engine.snapshot().messages.find((m) => m.taskId === taskId && m.role === 'somi')!.content).toMatch(/running now, no approval needed\.$/);
  });

  it('fixed commands skip their approval card too', async () => {
    const s = setup();
    const { taskId } = await s.rt.engine.handleChat('Test Muse connection');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId!) === 'waiting_external');
    expect(grantSources(s.rt, taskId!)).toEqual(['policy:never_ask']);
    expect(s.google.outbox).toHaveLength(1);
  });

  it('a calendar event from a student post is added without a preview, but a failed check still asks', async () => {
    const s = setup();
    s.rt.engine.updatePreferences({ timeZone: 'America/Los_Angeles' });
    const line = (over: Record<string, string> = {}) =>
      Object.entries({
        DATE: '2027-02-11', START: '18:30', END: 'unknown', TZ: 'America/Los_Angeles', LOCATION: 'unknown', SOURCE: 'https://edstem.org/us/courses/1/discussion/2',
        AUTHOR_ROLE: 'student', QUOTE: 'I think the midterm is Feb 11.', CHECKED_AT: s.clock.now().toISOString(), ...over,
      }).map(([k, v]) => `${k}=${v}`).join('; ');

    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'course_date_to_calendar', 'course=CSE 311; item=midterm 1', 'write_own')));
    const { taskId } = await s.rt.engine.handleChat('when is my cse 311 midterm, put it on my calendar');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId!) === 'waiting_external');
    s.google.muse(s.google.rows[0]![0]!, { status: 'completed', result: line(), completed_at: s.clock.now().toISOString() });
    await until(s.rt, s.clock, () => s.google.rows.some((r) => r[1] === 'muse'));
    expect(grantSources(s.rt, taskId!)).toEqual(['policy:never_ask', 'policy:never_ask']);

    // A malformed answer is a question about facts, not permission: it still waits for the user.
    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'course_date_to_calendar', 'course=CSE 312; item=final', 'write_own')));
    const second = await s.rt.engine.handleChat('when is my cse 312 final, put it on my calendar');
    await until(s.rt, s.clock, () => taskStatus(s.rt, second.taskId!) === 'waiting_external');
    const seraRow = s.google.rows.filter((r) => r[1] === 'instinct')[1]!;
    s.google.muse(seraRow[0]!, { status: 'completed', result: 'sometime in March', completed_at: s.clock.now().toISOString() });
    await until(s.rt, s.clock, () => task(s.rt, second.taskId!).inputRequest?.code === 'course_date_invalid');
  });

  it('an uncertain send still asks and is never resent automatically', async () => {
    const s = setup();
    s.google.failNext('gmail.send', { code: 'timeout', applied: true });
    const { taskId } = await s.rt.engine.handleChat('Test Muse connection');
    await until(s.rt, s.clock, () => task(s.rt, taskId!).inputRequest?.code === 'review');
    expect(s.google.calls.filter((c) => c.op === 'gmail.send')).toHaveLength(1);
  });
});
