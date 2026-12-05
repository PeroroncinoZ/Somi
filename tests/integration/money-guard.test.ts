/**
 * M10 Part B (D-075), through the engine with a fake model, sheet and
 * Messages: bank viewing runs like any read; money actions always stop at the
 * approval card, in every "Ask before" mode, and only the user's own approval
 * sends them. Fixtures only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { NO_NUMBERS_CLAUSE } from '../../src/adapters/muse-bridge';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { RoutineStep, stepsHash, type RoutineDraft } from '../../src/shared/routines';
import type { Preferences } from '../../src/shared/schemas';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeModel, oneStep } from '../fake-model';
import { openLiveRuntime, taskStatus, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, museEmail: 'muse@muse.example', senderEmail: 'me@example.com' };

function setup(askBefore: Preferences['askBefore']) {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-05T18:00:00.000Z');
  const google = new FakeGoogle();
  const messages = new FakeMessages();
  const model = new FakeModel();
  const rt = openLiveRuntime(dir, clock, google, sequentialIds(), messages, model);
  rt.engine.updatePreferences({ muse: SHEET, instinct: { doorbell: 'imessage', handle: '+12065550123' }, askBefore });
  rt.engine.start();
  return { rt, clock, google, messages, model };
}

async function settle(rt: Runtime, clock: ManualClock, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await rt.engine.runDueWork();
    clock.advance(1000);
  }
}

const task = (rt: Runtime, id: string) => rt.engine.snapshot().tasks.find((t) => t.id === id)!;
const lastSomi = (rt: Runtime) => rt.engine.snapshot().messages.filter((m) => m.role === 'somi').at(-1)!.content;

const BANK_READS: [string, string][] = [
  ['check my bank balance', "Check the user's bank account and report the current balance of each account."],
  ['show my payments this month', "List the payments made from the user's bank account this month."],
  ['any deposits this week?', "List deposits into the user's bank account this week."],
  ["last month's statement", "Summarize the user's bank statement for last month."],
];

describe('bank viewing is a normal read (D-075)', () => {
  for (const mode of ['important', 'never'] as const) {
    it.each(BANK_READS)(`"%s" under "${mode}": Sera read, no approval card, row carries the no-numbers clause`, async (text, instruction) => {
      const s = setup(mode);
      s.model.plans.push(FakeModel.plan(oneStep('instinct', 'read', instruction, 'read', "I'll have Sera look.")));
      const { taskId } = await s.rt.engine.handleChat(text);
      await settle(s.rt, s.clock);
      expect(task(s.rt, taskId!).title).toMatch(/^Sera: /);
      expect(task(s.rt, taskId!).inputRequest).toBeNull();
      expect(['running', 'waiting_external']).toContain(taskStatus(s.rt, taskId!));
      expect(s.google.rows).toHaveLength(1);
      expect(s.google.rows[0]![2]).toContain(NO_NUMBERS_CLAUSE);
      expect(s.messages.calls).toHaveLength(1);
      expect(lastSomi(s.rt)).toMatch(/running now, read-only, no approval needed\.$/);
    });
  }

  it('"every agent task" still asks for a bank read, as designed', async () => {
    const s = setup('every_agent_task');
    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'read', BANK_READS[0]![1])));
    const { taskId } = await s.rt.engine.handleChat(BANK_READS[0]![0]);
    await settle(s.rt, s.clock);
    expect(task(s.rt, taskId!).inputRequest?.code).toBe('approval');
    expect(task(s.rt, taskId!).inputRequest?.data?.money).toBeUndefined();
    expect(s.google.rows).toHaveLength(0);
  });
});

describe('money actions always ask (D-075)', () => {
  for (const mode of ['important', 'every_agent_task', 'never'] as const) {
    it(`"pay my credit card bill" under "${mode}": approval card says it's a money action; nothing is written or sent`, async () => {
      const s = setup(mode);
      s.model.plans.push(FakeModel.plan(oneStep('instinct', 'act', "Pay the user's credit card bill in full from checking.", 'write_external', "I'll get Sera on it.")));
      const { taskId } = await s.rt.engine.handleChat('pay my credit card bill');
      await settle(s.rt, s.clock);
      const req = task(s.rt, taskId!).inputRequest!;
      expect(req.code).toBe('approval');
      expect(req.data?.money).toBe('true');
      expect(req.message).toMatch(/^Money action, always asks\. To: credit card bill\. Approve to add row/);
      expect(s.google.rows).toHaveLength(0);
      expect(s.messages.calls).toHaveLength(0);
      expect(s.rt.engine.snapshot().messages.some((m) => m.role === 'somi' && /waiting for your approval in Tasks \(money action, always asks\)\.$/.test(m.content))).toBe(true);
    });
  }

  it('a money command the planner mislabelled as a read is caught, made an action, and asks even under "never"', async () => {
    const s = setup('never');
    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'read', 'Send $20 to Alex on Zelle.', 'read', 'Sending it.')));
    const { taskId } = await s.rt.engine.handleChat('send $20 to Alex on Zelle');
    await settle(s.rt, s.clock);
    const req = task(s.rt, taskId!).inputRequest!;
    expect(req.message).toMatch(/^Money action, always asks\. Amount: \$20\. To: Alex\. /);
    expect(req.data).toMatchObject({ money: 'true', amount: '$20', destination: 'Alex' });
    expect(s.rt.engine.repository.activityFor(taskId!).map((a) => a.detail)).toContain(
      'Money action: planned as a read, but it asks to move or spend money, so Somi made it an action that always asks (D-075).',
    );
    expect(s.google.rows).toHaveLength(0);
    // Approving sends exactly one row and one doorbell, with no read-only clause (it's an action now).
    s.rt.engine.resolve(taskId!, 'approve');
    await settle(s.rt, s.clock);
    expect(s.google.rows).toHaveLength(1);
    expect(s.google.rows[0]![2]).not.toMatch(/Read only:/);
    expect(s.messages.calls).toHaveLength(1);
  });

  it('a policy grant or an app-wide approval does not run a money action: only the user approval of that task does', async () => {
    const s = setup('never');
    s.model.plans.push(FakeModel.plan(oneStep('muse', 'act', 'Buy two tickets for Saturday.', 'write_external')));
    const { taskId } = await s.rt.engine.handleChat('buy two tickets for saturday');
    s.rt.engine.repository.insertGrant({ id: 'grant_sneaky', taskId: taskId!, source: 'policy:never_ask', toolScope: ['muse.create_row', 'muse.send_email'], resourceScope: 'x', now: '2026-12-05T18:00:00.000Z' });
    // A user approval that isn't for this very task (an app-wide grant) doesn't count either.
    s.rt.db
      .prepare('INSERT INTO grants (id, task_id, source, tool_scope, resource_scope, created_at) VALUES (?, NULL, ?, ?, ?, ?)')
      .run('grant_global', 'user_approval', JSON.stringify(['muse.create_row', 'muse.send_email']), 'x', '2026-12-05T18:00:00.000Z');
    await settle(s.rt, s.clock);
    expect(task(s.rt, taskId!).inputRequest?.data?.money).toBe('true');
    expect(s.google.rows).toHaveLength(0);
  });

  it('read phrasings about money are not caught', async () => {
    const s = setup('important');
    s.model.plans.push(FakeModel.plan(oneStep('instinct', 'read', 'How much did the user transfer to savings last month? Check the bank account.')));
    const { taskId } = await s.rt.engine.handleChat('how much did I transfer last month');
    await settle(s.rt, s.clock);
    expect(task(s.rt, taskId!).inputRequest).toBeNull();
    expect(s.google.rows).toHaveLength(1);
  });

  it('a routine saved before this rule with a money step still loads, but its money step never runs', async () => {
    const s = setup('never');
    const steps = [RoutineStep.parse({ agent: 'instinct', capability: 'read', instruction: 'pay my credit card bill', label: null })];
    const prefs = s.rt.engine.snapshot().preferences;
    const routine = { id: 'rt_old_bills', name: 'Old bills', enabled: true, triggers: ['old bills'], steps, approval: { stepsHash: stepsHash(steps), approvedAt: '2026-12-01T00:00:00.000Z' } };
    s.rt.engine.repository.setPreference('routines', { ...prefs.routines, items: [...prefs.routines.items, routine] }, '2026-12-05T18:00:00.000Z');
    await s.rt.engine.handleChat('old bills');
    await settle(s.rt, s.clock);
    expect(lastSomi(s.rt)).toMatch(/Sera's part is a money action\. Those always ask, so routines can't run them/);
    expect(s.google.rows).toHaveLength(0);
    expect(s.messages.calls).toHaveLength(0);
  });

  it('a routine with a money step cannot be saved', () => {
    const s = setup('never');
    const draft: RoutineDraft = {
      id: null,
      name: 'Bills',
      enabled: true,
      triggers: ['pay the bills'],
      steps: [{ agent: 'instinct', capability: 'read', instruction: 'pay my credit card bill', label: null }],
    };
    expect(() => s.rt.engine.routines({ op: 'save', approve: true, draft })).toThrow(/money actions always ask, so they can't be in a routine/i);
    expect(s.rt.engine.snapshot().preferences.routines.items.some((r) => r.name === 'Bills')).toBe(false);
  });
});
