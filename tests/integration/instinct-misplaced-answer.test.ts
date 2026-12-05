/**
 * Live finding (2026-12-05): Sera wrote her answer into the row's status
 * column ("MATH 208 A final: Tuesday Dec 15, …") instead of status
 * "completed" + the answer in result. Somi stopped with "unrecognized
 * status" and the chat said "Needs your OK". Somi now reads such a row as
 * her answer: at once when completed_at is set, or when the row is unchanged
 * on the next check. Fixtures only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { openLiveRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, pollIntervalSec: 60, expiryHours: 24 };
const ANSWER = 'MATH 208 A final: Tuesday Dec 15, 2026, 8:30 AM, 2:20 PM in KNE 130 (checked 5:22 PM)';

async function started() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-05T01:21:00.000Z');
  const google = new FakeGoogle();
  const messages = new FakeMessages();
  const rt = openLiveRuntime(dir, clock, google, sequentialIds(), messages);
  // As on the user's Mac: automatic iMessage doorbell, "Ask before: never".
  rt.engine.updatePreferences({ muse: SHEET, instinct: { doorbell: 'imessage', handle: '+12065550123' }, askBefore: 'never' });
  rt.engine.start();
  const { taskId } = await rt.engine.handleChat('Ask Sera to look up the date and time of the MATH 208 final exam on Canvas');
  await until(rt, clock, () => taskStatus(rt, taskId!) === 'waiting_external');
  return { rt, clock, google, taskId: taskId!, museTaskId: google.rows[0]![0]! };
}

async function until(rt: Runtime, clock: ManualClock, pred: () => boolean, maxMs = 10 * 60_000, stepMs = 5_000): Promise<void> {
  for (let t = 0; t <= maxMs; t += stepMs) {
    await rt.engine.runDueWork();
    if (pred()) return;
    clock.advance(stepMs);
  }
  throw new Error('condition not reached');
}

const view = (rt: Runtime, id: string) => rt.engine.snapshot().tasks.find((t) => t.id === id)!;
const inputCodes = (rt: Runtime, id: string) =>
  rt.engine.repository.activityFor(id).map((a) => a.detail);

describe('Sera puts her answer in the status column', () => {
  it('with completed_at set: finished at once, the answer is her result, and nobody is asked anything', async () => {
    const s = await started();
    s.google.muse(s.museTaskId, { status: ANSWER, completed_at: '2026-12-05T01:22:10Z' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.taskId) !== 'waiting_external');
    expect(taskStatus(s.rt, s.taskId)).toBe('succeeded');
    expect(view(s.rt, s.taskId).output).toMatchObject({ result: ANSWER, completedAt: '2026-12-05T01:22:10Z' });
    expect(inputCodes(s.rt, s.taskId).some((d) => /status column/.test(d))).toBe(true);
    expect(s.rt.engine.snapshot().messages.some((m) => /unrecognized status/.test(m.content))).toBe(false);
  });

  it('without completed_at: one more check, and if the row is unchanged it is her answer', async () => {
    const s = await started();
    s.google.muse(s.museTaskId, { status: ANSWER });
    await s.rt.engine.runDueWork();
    s.clock.advance(15_000);
    await s.rt.engine.runDueWork();
    expect(view(s.rt, s.taskId).inputRequest).toBeNull(); // never "needs your input"
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.taskId) === 'succeeded');
    expect(view(s.rt, s.taskId).output).toMatchObject({ result: ANSWER });
  });

  it('a progress note that keeps changing is not taken as the answer', async () => {
    const s = await started();
    // Plain notes without "…": only time tells them from an answer.
    for (const note of ['Found the MATH 208 course page', 'Reading the syllabus now', 'Syllabus says see the exam schedule']) {
      s.google.muse(s.museTaskId, { status: note });
      await s.rt.engine.runDueWork();
      s.clock.advance(20_000);
      await s.rt.engine.runDueWork();
      s.clock.advance(20_000);
    }
    expect(taskStatus(s.rt, s.taskId)).toBe('waiting_external');
    s.google.muse(s.museTaskId, { status: 'completed', result: ANSWER, completed_at: '2026-12-05T01:25:00Z' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.taskId) === 'succeeded');
    expect(view(s.rt, s.taskId).output).toMatchObject({ result: ANSWER });
  });

  it('a progress note that stays put for minutes is still not the answer', async () => {
    const s = await started();
    s.google.muse(s.museTaskId, { status: 'In progress: checking Canvas…' });
    for (let i = 0; i < 20; i++) {
      await s.rt.engine.runDueWork();
      s.clock.advance(15_000);
    }
    expect(taskStatus(s.rt, s.taskId)).toBe('waiting_external');
    expect(view(s.rt, s.taskId).inputRequest).toBeNull();
  });

  it('columns shifted by one (answer in status, "completed" in result): her answer, finished', async () => {
    const s = await started();
    s.google.muse(s.museTaskId, { status: ANSWER, result: 'completed', completed_at: '2026-12-05T01:22:10Z' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.taskId) !== 'waiting_external');
    expect(taskStatus(s.rt, s.taskId)).toBe('succeeded');
    expect(view(s.rt, s.taskId).output).toMatchObject({ result: ANSWER });
  });

  it('a row that already stopped with "unrecognized status" finishes on "Check again"', async () => {
    const s = await started();
    // The state the user's existing tasks are in: waiting for input on an unknown status.
    s.rt.db
      .prepare(`UPDATE tasks SET status = 'waiting_user', input_request_json = ? WHERE id = ?`)
      .run(JSON.stringify({ code: 'unknown_status', message: 'Row 2 has an unrecognized status', choices: [{ id: 'recheck', label: 'Check again' }, { id: 'cancel', label: 'Cancel task' }] }), s.taskId);
    s.google.muse(s.museTaskId, { status: ANSWER });
    s.rt.engine.resolve(s.taskId, 'recheck');
    await until(s.rt, s.clock, () => taskStatus(s.rt, s.taskId) === 'succeeded');
    expect(view(s.rt, s.taskId).output).toMatchObject({ result: ANSWER });
  });
});
