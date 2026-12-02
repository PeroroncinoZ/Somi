import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { openLiveRuntime, openRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

/** Instinct needs only the shared sheet; the Muse email fields stay empty. */
const SETTINGS = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, pollIntervalSec: 60, expiryHours: 24 };
const ROW_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=42&range=A2:F2`;

function setup() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-01T18:00:00.000Z');
  const google = new FakeGoogle();
  google.email = 'any-account@example.com'; // no sender check for Instinct: Somi sends it nothing
  const ids = sequentialIds();
  let rt = openLiveRuntime(dir, clock, google, ids);
  rt.engine.updatePreferences({ muse: SETTINGS });
  rt.engine.start();
  return {
    clock,
    google,
    get rt() {
      return rt;
    },
    async restart() {
      await rt.close();
      rt = openLiveRuntime(dir, clock, google, ids);
      rt.engine.start();
      return rt;
    },
  };
}

async function until(rt: Runtime, clock: ManualClock, pred: () => boolean, maxMs = 10 * 60_000, stepMs = 5_000): Promise<void> {
  for (let t = 0; t <= maxMs; t += stepMs) {
    await rt.engine.runDueWork();
    if (pred()) return;
    clock.advance(stepMs);
  }
  throw new Error('condition not reached');
}

/** Runs due work across a span of time without expecting any change. */
async function idle(rt: Runtime, clock: ManualClock, ms: number, stepMs = 15 * 60_000): Promise<void> {
  for (let t = 0; t < ms; t += stepMs) {
    await rt.engine.runDueWork();
    clock.advance(stepMs);
  }
  await rt.engine.runDueWork();
}

function task(rt: Runtime, id: string) {
  return rt.engine.snapshot().tasks.find((t) => t.id === id)!;
}

function scopeOf(rt: Runtime, id: string): { museTaskId: string; nonce?: string; agent: string } {
  return JSON.parse(rt.engine.repository.stepsFor(id)[1]!.input_json).scope;
}

const appends = (g: FakeGoogle) => g.calls.filter((c) => c.op === 'sheets.append').length;
const emails = (g: FakeGoogle) => g.calls.filter((c) => c.op === 'gmail.send').length;

/** Approve and run until the manual doorbell is showing. */
async function toDoorbell(s: ReturnType<typeof setup>, text = 'Test Instinct connection') {
  const { taskId } = await s.rt.engine.handleChat(text);
  expect(taskId).not.toBeNull();
  await s.rt.engine.runDueWork();
  expect(task(s.rt, taskId!).inputRequest?.code).toBe('approval');
  s.rt.engine.resolve(taskId!, 'approve');
  await until(s.rt, s.clock, () => task(s.rt, taskId!).inputRequest?.code === 'manual_wake');
  return taskId!;
}

describe('Instinct bridge (manual doorbell)', () => {
  it('requires explicit approval before any sheet write', async () => {
    const s = setup();
    const { taskId } = await s.rt.engine.handleChat('Test Instinct connection');
    await s.rt.engine.runDueWork();
    const t = task(s.rt, taskId!);
    expect(t.status).toBe('waiting_user');
    expect(t.inputRequest!.choices).toEqual([{ id: 'approve', label: 'Approve and add the row' }, { id: 'cancel', label: 'Cancel task' }]);
    expect(t.inputRequest!.message).toMatch(/assigned to instinct.*Somi sends nothing to Instinct/);
    await idle(s.rt, s.clock, 60 * 60_000);
    expect(s.google.writes()).toEqual([]);
    expect(() => s.rt.engine.resolve(taskId!, 'sent')).toThrow(/not available/);
    s.rt.engine.resolve(taskId!, 'cancel');
    expect(taskStatus(s.rt, taskId!)).toBe('cancelled');
    expect(s.google.writes()).toEqual([]);
  });

  it('connection test: one row, the exact wake message, no polling until "I sent it", survives restarts', async () => {
    const s = setup();
    const taskId = await toDoorbell(s);
    const { museTaskId, nonce, agent } = scopeOf(s.rt, taskId);
    expect(agent).toBe('instinct');

    // Row written once, assigned to instinct, carrying the rules and the code.
    expect(s.google.rows).toHaveLength(1);
    const [id, assignee, instruction, status] = s.google.rows[0]!;
    expect([id, assignee, status]).toEqual([museTaskId, 'instinct', 'pending']);
    expect(instruction).toContain(nonce!);
    expect(instruction).toMatch(/If it is not "pending", do nothing/);
    expect(instruction).toMatch(/needs_input and result to "waiting for Duo"/);
    expect(instruction).toMatch(/Never write passwords, Duo codes/);
    expect(instruction).not.toMatch(/email/i);

    // The doorbell: exact message, only "I sent it" or cancel.
    const req = task(s.rt, taskId).inputRequest!;
    expect(req.data!.wakeMessage).toBe(`Somi task ${museTaskId}. Row: ${ROW_URL} — follow the instruction in that row. Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result.`);
    expect(req.choices.map((c) => c.id)).toEqual(['sent', 'cancel']);

    // Nothing polls (and nothing is sent) while waiting for the user, even across a restart.
    const callsBefore = s.google.calls.length;
    await idle(s.rt, s.clock, 6 * 3600_000);
    let rt = await s.restart();
    await idle(rt, s.clock, 30 * 60_000);
    expect(s.google.calls.length).toBe(callsBefore);
    expect(task(rt, taskId).inputRequest!.data!.wakeMessage).toBe(req.data!.wakeMessage);

    rt.engine.resolve(taskId, 'sent');
    await until(rt, s.clock, () => taskStatus(rt, taskId) === 'waiting_external');
    expect(s.google.calls.length).toBeGreaterThan(callsBefore);

    // Quit while polling; Instinct answers while Somi is closed.
    rt = await s.restart();
    expect(taskStatus(rt, taskId)).toBe('waiting_external');
    s.google.muse(museTaskId, { status: 'completed', result: nonce!, completed_at: '2026-12-02T01:00:00Z' });
    await until(rt, s.clock, () => taskStatus(rt, taskId) === 'succeeded');

    const done = task(rt, taskId);
    expect(done.output).toMatchObject({ agent: 'instinct', museTaskId, result: nonce, verifiedNonce: nonce, row: 2 });
    expect(done.receipts.map((r) => r.provider)).toEqual(['google-sheets']);
    expect(rt.engine.snapshot().messages.at(-1)!.content).toMatch(/Instinct connection test passed.*Your message → Instinct → sheet → Somi works/);
    expect(appends(s.google)).toBe(1);
    expect(emails(s.google)).toBe(0);
    expect(s.google.outbox).toEqual([]);
    const activity = rt.engine.repository.activityFor(taskId).map((a) => a.detail);
    expect(activity).toContain('manual_wake: sent');
  });

  it('an uncertain append is reconciled by task ID: the row exists exactly once', async () => {
    const s = setup();
    s.google.failNext('sheets.append', { code: 'timeout', applied: true });
    const taskId = await toDoorbell(s, 'Ask Sera to check Gradescope for due dates this week');
    expect(s.google.rows).toHaveLength(1);
    expect(appends(s.google)).toBe(1);
    const effect = s.rt.db.prepare(`SELECT reconciliation FROM effects WHERE task_id = ?`).get(taskId) as { reconciliation: string };
    expect(effect.reconciliation).toBe('confirmed_by_reconcile');
  });

  it('surfaces a Duo wait to the user without echoing the row text, then keeps checking once acknowledged', async () => {
    const s = setup();
    const taskId = await toDoorbell(s, 'Ask Sera to check Gradescope for due dates this week');
    s.rt.engine.resolve(taskId, 'sent');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    const { museTaskId } = scopeOf(s.rt, taskId);

    // Instinct (wrongly) includes a code; Somi must never display or store it.
    s.google.muse(museTaskId, { status: 'needs_input', result: 'waiting for Duo (passcode 482913)' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_user');
    const req = task(s.rt, taskId).inputRequest!;
    expect(req.code).toBe('duo_wait');
    expect(req.message).toMatch(/waiting for Duo.*Approve the Duo prompt on your phone/);
    expect(req.choices.map((c) => c.id)).toEqual(['recheck', 'cancel']);
    const stored = JSON.stringify(s.rt.engine.snapshot());
    expect(stored).not.toContain('482913');

    s.rt.engine.resolve(taskId, 'recheck');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    await idle(s.rt, s.clock, 30 * 60_000, 60_000);
    expect(taskStatus(s.rt, taskId)).toBe('waiting_external'); // same Duo wait is not re-raised

    s.google.muse(museTaskId, { status: 'completed', result: 'HW3 due Fri 11:59 PM', completed_at: '2026-12-01T19:00:00Z' });
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'succeeded');
    expect(task(s.rt, taskId).output).toMatchObject({ agent: 'instinct', result: 'HW3 due Fri 11:59 PM' });
    expect(s.rt.engine.snapshot().messages.at(-1)!.content).toMatch(/Result from Instinct \(untrusted text\)/);
    expect(s.google.writes()).toHaveLength(1);
  });

  it('rejects a result from a row assigned to someone other than instinct', async () => {
    const s = setup();
    const taskId = await toDoorbell(s);
    s.rt.engine.resolve(taskId, 'sent');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    const { museTaskId, nonce } = scopeOf(s.rt, taskId);

    s.google.muse(museTaskId, { assigned_to: 'muse', status: 'completed', result: nonce! });
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'reassigned');
    expect(task(s.rt, taskId).inputRequest!.message).toMatch(/assigned to "muse", not Instinct/);
    s.rt.engine.resolve(taskId, 'recheck');
    await idle(s.rt, s.clock, 30 * 60_000, 60_000);
    expect(taskStatus(s.rt, taskId)).not.toBe('succeeded');
    expect(task(s.rt, taskId).output).toBeNull();
  });

  it('expiry counts from "I sent it", fails without re-dispatch, and never repeats the doorbell', async () => {
    const s = setup();
    const taskId = await toDoorbell(s);
    await idle(s.rt, s.clock, 30 * 3600_000, 3600_000); // user sends a day later: not expired
    expect(task(s.rt, taskId).inputRequest?.code).toBe('manual_wake');

    s.rt.engine.resolve(taskId, 'sent');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    s.clock.advance(23 * 3600_000);
    await s.rt.engine.runDueWork();
    expect(taskStatus(s.rt, taskId)).toBe('waiting_external');

    const rt = await s.restart();
    s.clock.advance(2 * 3600_000);
    await until(rt, s.clock, () => taskStatus(rt, taskId) === 'failed');
    expect(task(rt, taskId).statusReason).toMatch(/No result from Instinct within 24 h.*did not resend/);
    expect(task(rt, taskId).inputRequest).toBeNull();
    expect(appends(s.google)).toBe(1);
    expect(emails(s.google)).toBe(0);
    const wake = rt.engine.repository.stepsFor(taskId).find((st) => st.capability === 'bridge.manual_wake')!;
    expect(wake.attempts).toBe(2); // shown once, completed once after "I sent it"
    await idle(rt, s.clock, 6 * 3600_000, 3600_000);
    expect(appends(s.google)).toBe(1);
  });

  it('a sheet change after approval blocks the write; Muse email settings do not matter', async () => {
    const s = setup();
    const { taskId } = await s.rt.engine.handleChat('Ask Instinct to post nothing; just reply ok');
    await s.rt.engine.runDueWork();
    s.rt.engine.updatePreferences({ muse: { ...SETTINGS, museEmail: 'muse@muse.example' } }); // unrelated to Instinct
    s.rt.engine.updatePreferences({ muse: { ...SETTINGS, sheetName: 'Other tab' } });
    s.rt.engine.resolve(taskId!, 'approve');
    await until(s.rt, s.clock, () => task(s.rt, taskId!).inputRequest?.code === 'config_changed');
    expect(s.google.writes()).toEqual([]);
  });

  it('does not prepare a task without the sheet or in demo mode; the connection is labeled truthfully', async () => {
    const s = setup();
    const conn = () => s.rt.engine.snapshot().connections.find((c) => c.id === 'instinct')!;
    expect(conn()).toMatchObject({ label: 'Instinct (manual message + Google Sheet)', mode: 'live' });
    expect(conn().reason).toMatch(/You send Instinct the wake message yourself.*unverified and unused/);

    s.rt.engine.updatePreferences({ muse: { ...SETTINGS, sheetName: null } });
    expect(conn().mode).toBe('unconfigured');
    expect((await s.rt.engine.handleChat('Test Instinct connection')).taskId).toBeNull();
    expect(s.rt.engine.snapshot().messages.at(-1)!.content).toMatch(/Instinct is not set up yet/);
    s.rt.engine.updatePreferences({ muse: SETTINGS });
    s.google.connected = false;
    expect((await s.rt.engine.handleChat('Ask Sera to check Ed')).taskId).toBeNull();
    expect(s.google.writes()).toEqual([]);

    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const demo = openRuntime(dir, new ManualClock());
    demo.engine.updatePreferences({ muse: SETTINGS, liveMode: true });
    expect((await demo.engine.handleChat('Test Instinct connection')).taskId).toBeNull();
    expect(demo.engine.snapshot().messages.at(-1)!.content).toMatch(/Instinct bridge only runs in live mode/);
    expect(demo.engine.snapshot().connections.find((c) => c.id === 'instinct')!.mode).toBe('unconfigured');
    await demo.close();
  });
});
