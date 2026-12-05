/**
 * Live finding (2026-12-05, D-072): follow-up chat about a running Sera
 * lookup was planned as the same lookup again, twice: three rows and three
 * iMessages for one question. Fixtures only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeModel, oneStep } from '../fake-model';
import { openLiveRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, museEmail: 'muse@muse.example', senderEmail: 'me@example.com' };

async function setup() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-05T01:17:00.000Z');
  const google = new FakeGoogle();
  const messages = new FakeMessages();
  const model = new FakeModel();
  const rt = openLiveRuntime(dir, clock, google, sequentialIds(), messages, model);
  rt.engine.updatePreferences({ muse: SHEET, instinct: { doorbell: 'imessage', handle: '+12065550123' }, askBefore: 'never' });
  rt.engine.start();
  model.plans.push(FakeModel.plan(oneStep('instinct', 'read', 'Look up the date and time of the MATH 208 final exam on the course sites (Canvas, Ed or Gradescope).', 'read', "On it, I'll have Sera look it up.")));
  const { taskId } = await rt.engine.handleChat('can you check when my math 208 final exam is');
  await until(rt, clock, () => taskStatus(rt, taskId!) === 'waiting_external');
  return { rt, clock, google, messages, model, first: taskId! };
}

async function until(rt: Runtime, clock: ManualClock, pred: () => boolean, maxMs = 5 * 60_000, stepMs = 5_000): Promise<void> {
  for (let t = 0; t <= maxMs; t += stepMs) {
    await rt.engine.runDueWork();
    if (pred()) return;
    clock.advance(stepMs);
  }
  throw new Error('condition not reached');
}

const lastSomi = (rt: Runtime) => rt.engine.snapshot().messages.filter((m) => m.role === 'somi').at(-1)!;
const agentTasks = (rt: Runtime) => rt.engine.snapshot().tasks.filter((t) => /^Sera:|^Muse:/.test(t.title));
const plannedRedo = (instruction = 'Look up the date and time of the MATH 208 final exam on Canvas.') =>
  FakeModel.plan(oneStep('instinct', 'read', instruction, 'read', "Good catch. I'll have Sera look it up again so you get a checked answer."));

describe('a follow-up about a running request (D-072)', () => {
  it('is not sent to Sera again: no new task, row or iMessage, and the reply says she is already on it', async () => {
    const s = await setup();
    for (const text of ['on sheets it shows sera already did the task?', 'it does not to be verified']) {
      s.model.plans.push(plannedRedo());
      const turn = await s.rt.engine.handleChat(text);
      expect(turn.taskId).toBe(s.first);
      await s.rt.engine.runDueWork();
    }
    expect(agentTasks(s.rt)).toHaveLength(1);
    expect(s.google.rows).toHaveLength(1);
    expect(s.messages.calls).toHaveLength(1);
    const reply = lastSomi(s.rt);
    expect(reply.content).toMatch(/^Sera is already working on that \("Look up the date and time of the MATH 208 final exam/);
    expect(reply.content).toMatch(/I didn't send her a second request\. Say "check again" if you want a new lookup\.$/);
    expect(reply.content).not.toMatch(/look it up again/);
    expect(s.rt.engine.repository.activityFor(s.first).map((a) => a.detail)).toContain('A follow-up asked for the same request again; Somi did not send a second one.');
  });

  it('the planner is told what is already running (titles only, from code)', async () => {
    const s = await setup();
    s.model.plans.push(FakeModel.plan({ reply: 'Sera is still on it.', steps: [] }));
    await s.rt.engine.handleChat('any update?');
    const last = s.model.requests.filter((r) => r.purpose === 'plan').at(-1)!.messages.at(-1)!.content;
    expect(last).toMatch(/^\[Somi's note — already running, don't plan these again:\n• Sera: Look up the date and time of the MATH 208 final exam.* \(waiting for the result\)\]\n\n<reply_language>en<\/reply_language>\nany update\?$/);
    expect(last).not.toContain('SOMI-'); // no task IDs
  });

  it('the same words for the other construct are not a repeat', async () => {
    const s = await setup();
    s.model.plans.push(FakeModel.plan(oneStep('muse', 'read', 'Look up the date and time of the MATH 208 final exam on Canvas.', 'read', 'Asking Seori.')));
    await s.rt.engine.handleChat('ask seori too');
    await until(s.rt, s.clock, () => s.google.rows.length === 2);
    expect(s.google.rows.map((r) => r[1])).toEqual(['instinct', 'muse']);
  });

  it('"check again" does send a new lookup', async () => {
    const s = await setup();
    s.model.plans.push(plannedRedo());
    await s.rt.engine.handleChat('can you have Sera check again?');
    await until(s.rt, s.clock, () => s.google.rows.length === 2);
    expect(agentTasks(s.rt)).toHaveLength(2);
  });

  it('a different request still goes out, and a finished request can be asked again', async () => {
    const s = await setup();
    s.model.plans.push(plannedRedo('Look up the date and time of the CSE 311 final exam on Canvas.'));
    await s.rt.engine.handleChat('and my cse 311 final?');
    await until(s.rt, s.clock, () => s.google.rows.length === 2);

    s.google.muse(s.google.rows[0]![0]!, { status: 'completed', result: 'Tue Dec 15, 8:30 AM', completed_at: '2026-12-05T01:20:00Z' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.first) === 'succeeded');
    s.model.plans.push(plannedRedo());
    await s.rt.engine.handleChat('when is my math 208 final');
    await until(s.rt, s.clock, () => s.google.rows.length === 3);
  });
});
