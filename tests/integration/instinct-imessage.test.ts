import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import { createRuntime, type Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { WAKE_MESSAGE_PATTERN } from '../../src/shared/messages';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeDesktop, PACING, openLiveRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, pollIntervalSec: 60, expiryHours: 24 };
const HANDLE = '+12065550123';
const AUTO = { doorbell: 'imessage' as const, handle: HANDLE };
const ROW_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=42&range=A2:F2`;

function setup() {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-02T18:00:00.000Z');
  const google = new FakeGoogle();
  const messages = new FakeMessages();
  const ids = sequentialIds();
  let rt = openLiveRuntime(dir, clock, google, ids, messages);
  rt.engine.updatePreferences({ muse: SHEET, instinct: AUTO });
  rt.engine.start();
  return {
    clock,
    google,
    messages,
    get rt() {
      return rt;
    },
    async restart() {
      await rt.close();
      rt = openLiveRuntime(dir, clock, google, ids, messages);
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

async function idle(rt: Runtime, clock: ManualClock, ms: number, stepMs = 5 * 60_000): Promise<void> {
  for (let t = 0; t < ms; t += stepMs) {
    await rt.engine.runDueWork();
    clock.advance(stepMs);
  }
  await rt.engine.runDueWork();
}

const task = (rt: Runtime, id: string) => rt.engine.snapshot().tasks.find((t) => t.id === id)!;
const scopeOf = (rt: Runtime, id: string): { museTaskId: string; nonce?: string; imessageTo?: string } =>
  JSON.parse(rt.engine.repository.stepsFor(id)[1]!.input_json).scope;
const effectOf = (rt: Runtime, id: string) =>
  rt.db.prepare(`SELECT status, reconciliation FROM effects WHERE task_id = ? AND operation = 'bridge.send_imessage'`).get(id) as
    | { status: string; reconciliation: string | null }
    | undefined;

async function approve(s: ReturnType<typeof setup>, text = 'Test Instinct connection') {
  const { taskId } = await s.rt.engine.handleChat(text);
  expect(taskId).not.toBeNull();
  await s.rt.engine.runDueWork();
  s.rt.engine.resolve(taskId!, 'approve');
  return taskId!;
}

describe('iMessage is the default doorbell (D-066)', () => {
  function fresh() {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const clock = new ManualClock('2026-12-03T18:00:00.000Z');
    const google = new FakeGoogle();
    const messages = new FakeMessages();
    const open = () => openLiveRuntime(dir, clock, google, sequentialIds(), messages);
    return { open, clock, messages };
  }

  it('a fresh install defaults to iMessage; once the handle is set, Sera is woken automatically', async () => {
    const f = fresh();
    const rt = f.open();
    expect(rt.engine.snapshot().preferences.instinct).toEqual({ doorbell: 'imessage', handle: null });
    rt.engine.updatePreferences({ muse: SHEET, instinct: { doorbell: 'imessage', handle: HANDLE } });
    rt.engine.start();
    const { taskId } = await rt.engine.handleChat('Test Instinct connection');
    await rt.engine.runDueWork();
    rt.engine.resolve(taskId!, 'approve');
    await until(rt, f.clock, () => f.messages.calls.length === 1);
    expect(f.messages.calls[0]!.to).toBe(HANDLE);
    await rt.close();
  });

  it('a saved "manual" with a handle (the old opt-in default) switches to iMessage once; choosing manual again sticks', async () => {
    const f = fresh();
    let rt = f.open();
    rt.engine.repository.setPreference('instinct', { doorbell: 'manual', handle: HANDLE }, '2026-12-01T00:00:00.000Z');
    rt.db.prepare("DELETE FROM preferences WHERE key = 'migration:doorbell-imessage'").run();
    await rt.close();
    rt = f.open();
    expect(rt.engine.snapshot().preferences.instinct).toEqual({ doorbell: 'imessage', handle: HANDLE });
    rt.engine.updatePreferences({ instinct: { doorbell: 'manual', handle: HANDLE } });
    await rt.close();
    rt = f.open();
    expect(rt.engine.snapshot().preferences.instinct).toEqual({ doorbell: 'manual', handle: HANDLE });
    await rt.close();
  });

  it('a saved "manual" without a handle is left alone', async () => {
    const f = fresh();
    let rt = f.open();
    rt.engine.repository.setPreference('instinct', { doorbell: 'manual', handle: null }, '2026-12-01T00:00:00.000Z');
    rt.db.prepare("DELETE FROM preferences WHERE key = 'migration:doorbell-imessage'").run();
    await rt.close();
    rt = f.open();
    expect(rt.engine.snapshot().preferences.instinct).toEqual({ doorbell: 'manual', handle: null });
    await rt.close();
  });
});

describe('Instinct automatic doorbell (iMessage)', () => {
  it('names the recipient and sender account on the approval card; nothing is sent before approval', async () => {
    const s = setup();
    const { taskId } = await s.rt.engine.handleChat('Test Instinct connection');
    await s.rt.engine.runDueWork();
    const req = task(s.rt, taskId!).inputRequest!;
    expect(req.code).toBe('approval');
    expect(req.message).toContain(`send ${HANDLE} one iMessage from your Messages account`);
    expect(req.message).toMatch(/only the task ID and the row link.*never resends on its own/);
    expect(req.choices).toEqual([{ id: 'approve', label: 'Approve, add the row and send' }, { id: 'cancel', label: 'Cancel task' }]);
    await idle(s.rt, s.clock, 60 * 60_000);
    expect(s.messages.calls).toEqual([]);
    expect(s.google.writes()).toEqual([]);
    s.rt.engine.resolve(taskId!, 'cancel');
    await idle(s.rt, s.clock, 10 * 60_000);
    expect(s.messages.calls).toEqual([]);
  });

  it('sends exactly one iMessage with the fixed wake text, starts polling, and never resends after restart', async () => {
    const s = setup();
    const taskId = await approve(s);
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    const { museTaskId, nonce, imessageTo } = scopeOf(s.rt, taskId);
    expect(imessageTo).toBe(HANDLE);

    expect(s.messages.calls).toEqual([{ to: HANDLE, text: `Somi task ${museTaskId}. Row: ${ROW_URL} — follow the instruction in that row. Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result.` }]);
    expect(WAKE_MESSAGE_PATTERN.test(s.messages.calls[0]!.text)).toBe(true);
    expect(s.google.rows).toHaveLength(1);
    expect(task(s.rt, taskId).receipts.map((r) => [r.provider, r.externalId])).toContainEqual(['imessage', 'accepted-by-messages']);

    const rt = await s.restart();
    await idle(rt, s.clock, 30 * 60_000, 60_000);
    expect(s.messages.calls).toHaveLength(1);
    s.google.muse(museTaskId, { status: 'completed', result: `${nonce} (checked 10:05 AM)`, completed_at: '2026-12-02T18:05:00Z' });
    await until(rt, s.clock, () => taskStatus(rt, taskId) === 'succeeded');
    expect(task(rt, taskId).output).toMatchObject({ agent: 'instinct', verifiedNonce: nonce });
    expect(s.messages.calls).toHaveLength(1);
    expect(s.google.outbox).toEqual([]);
  });

  it('an uncertain send waits for the user, survives restart without resending, and "it was sent" starts polling', async () => {
    const s = setup();
    s.messages.next.push({ ok: false, code: 'uncertain', message: 'Messages did not finish within 90 s.' });
    const taskId = await approve(s);
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'review');
    const req = task(s.rt, taskId).inputRequest!;
    expect(req.message).toMatch(/could not confirm whether the iMessage to Instinct was sent.*will not resend/);
    expect(req.choices.map((c) => c.id)).toEqual(['confirm_done', 'retry', 'manual', 'cancel']);

    s.clock.advance(3 * 3600_000);
    const rt = await s.restart();
    await idle(rt, s.clock, 60 * 60_000);
    expect(taskStatus(rt, taskId)).toBe('waiting_user');
    expect(s.messages.calls).toHaveLength(1);

    rt.engine.resolve(taskId, 'confirm_done');
    await until(rt, s.clock, () => taskStatus(rt, taskId) === 'waiting_external');
    expect(s.messages.calls).toHaveLength(1);
    expect(task(rt, taskId).receipts.find((r) => r.provider === 'imessage')!.externalId).toBe('confirmed-by-user');
  });

  it('"send again" after an uncertain send sends exactly one more time, only when chosen', async () => {
    const s = setup();
    s.messages.next.push({ ok: false, code: 'uncertain', message: 'error at send' });
    const taskId = await approve(s);
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'review');
    await idle(s.rt, s.clock, 30 * 60_000);
    expect(s.messages.calls).toHaveLength(1);
    s.rt.engine.resolve(taskId, 'retry');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    expect(s.messages.calls).toHaveLength(2);
    await idle(s.rt, s.clock, 30 * 60_000, 60_000);
    expect(s.messages.calls).toHaveLength(2);
  });

  it('"copy and send manually" after an uncertain send switches to the manual doorbell; Somi sends nothing more', async () => {
    const s = setup();
    s.messages.next.push({ ok: false, code: 'uncertain', message: 'error at send' });
    const taskId = await approve(s);
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'review');
    s.rt.engine.resolve(taskId, 'manual');
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'manual_wake');
    const { museTaskId } = scopeOf(s.rt, taskId);
    expect(task(s.rt, taskId).inputRequest!.data!.wakeMessage).toBe(`Somi task ${museTaskId}. Row: ${ROW_URL} — follow the instruction in that row. Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result.`);
    expect(effectOf(s.rt, taskId)!.reconciliation).toBe('user_switched_to_manual');
    s.rt.engine.resolve(taskId, 'sent');
    await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
    expect(s.messages.calls).toHaveLength(1);
  });

  for (const [code, why] of [
    ['permission_denied', /Privacy & Security → Automation/],
    ['not_signed_in', /no connected iMessage account/],
    ['dry_run', /Dry-run mode/],
  ] as const) {
    it(`${code}: nothing was sent, so the task falls back to the manual doorbell with the reason`, async () => {
      const s = setup();
      const messages = {
        permission_denied: 'macOS did not allow Somi to control Messages (System Settings → Privacy & Security → Automation).',
        not_signed_in: 'Messages has no connected iMessage account on this Mac.',
        dry_run: 'Dry-run mode (SOMI_DESKTOP_DRY_RUN): Somi did not send the message.',
      };
      s.messages.next.push({ ok: false, code, message: messages[code] });
      const taskId = await approve(s);
      await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'manual_wake');
      const req = task(s.rt, taskId).inputRequest!;
      expect(req.message).toMatch(why);
      expect(req.message).toMatch(/Somi did not send the iMessage/);
      expect(req.choices.map((c) => c.id)).toEqual(['sent', 'cancel']);
      expect(req.data!.wakeMessage).toMatch(WAKE_MESSAGE_PATTERN);
      expect(effectOf(s.rt, taskId)!.status).toBe('prepared'); // recorded as not sent
      s.rt.engine.resolve(taskId, 'sent');
      await until(s.rt, s.clock, () => taskStatus(s.rt, taskId) === 'waiting_external');
      await idle(s.rt, s.clock, 30 * 60_000, 60_000);
      expect(s.messages.calls).toHaveLength(1); // the one attempt that macOS refused; never retried
      expect(task(s.rt, taskId).receipts.some((r) => r.provider === 'imessage')).toBe(false);
    });
  }

  it('a recipient change after approval blocks the send', async () => {
    const s = setup();
    const taskId = await approve(s);
    s.rt.engine.updatePreferences({ instinct: { doorbell: 'imessage', handle: '+12065559999' } });
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'config_changed');
    expect(s.messages.calls).toEqual([]);
  });

  it('the manual setting keeps the manual doorbell; a missing handle prepares nothing', async () => {
    const s = setup();
    s.rt.engine.updatePreferences({ instinct: { doorbell: 'manual', handle: HANDLE } });
    expect(s.rt.engine.snapshot().connections.find((c) => c.id === 'instinct')!.label).toBe('Instinct (manual message + Google Sheet)');
    const taskId = await approve(s);
    await until(s.rt, s.clock, () => task(s.rt, taskId).inputRequest?.code === 'manual_wake');
    expect(s.messages.calls).toEqual([]);

    // iMessage without a handle (the new default, D-066): the task still runs, with the manual doorbell.
    s.rt.engine.updatePreferences({ instinct: { doorbell: 'imessage', handle: null } });
    const noHandle = s.rt.engine.snapshot().connections.find((c) => c.id === 'instinct')!;
    expect(noHandle).toMatchObject({ mode: 'live', label: 'Instinct (manual message + Google Sheet)' });
    expect(noHandle.reason).toMatch(/^Add Instinct's iMessage handle/);
    const manualTask = await approve(s, 'Ask Sera to check Ed');
    expect(scopeOf(s.rt, manualTask).imessageTo).toBeUndefined();
    await until(s.rt, s.clock, () => task(s.rt, manualTask).inputRequest?.code === 'manual_wake');
    expect(s.messages.calls).toEqual([]);
    s.rt.engine.updatePreferences({ instinct: AUTO });
    const conn = s.rt.engine.snapshot().connections.find((c) => c.id === 'instinct')!;
    expect(conn).toMatchObject({ label: 'Instinct (iMessage + Google Sheet)', mode: 'live' });
    expect(conn.reason).toMatch(/does not confirm delivery.*never repeated automatically.*never reads Messages/);
  });

  it('demo mode never sends, even with the automatic doorbell configured', async () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const messages = new FakeMessages();
    const rt = createRuntime({ dataDir: dir, clock: new ManualClock(), ids: sequentialIds(), desktop: new FakeDesktop(), messages, google: new FakeGoogle(), mode: 'demo', pacing: PACING, autoSchedule: false });
    rt.engine.updatePreferences({ muse: SHEET, instinct: AUTO, liveMode: true });
    expect((await rt.engine.handleChat('Test Instinct connection')).taskId).toBeNull();
    expect(rt.engine.snapshot().connections.find((c) => c.id === 'instinct')!.mode).toBe('unconfigured');
    expect(messages.calls).toEqual([]);
    await rt.close();
  });
});
