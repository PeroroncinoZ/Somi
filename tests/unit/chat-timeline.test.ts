import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/shared/chat-timeline';
import type { MessageView, TaskStatus, TaskView } from '../../src/shared/schemas';

let n = 0;
function msg(role: MessageView['role'], content: string, taskId: string | null = null): MessageView {
  n += 1;
  return { id: `msg_${String(n).padStart(8, '0')}`, role, content, createdAt: '2026-12-02T10:00:00.000Z', taskId };
}
function task(id: string, status: TaskStatus, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, title: "Muse: Change the event 'Start CSE 311 Homework 7'", request: 'extend it', status, connectionMode: 'live',
    createdAt: '2026-12-02T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', lastCheckAt: null, nextCheckAt: null,
    statusReason: null, inputRequest: null, steps: [], receipts: [], output: null, ...extra,
  } as TaskView;
}

const T = 'task_hw700001';
const conversation = () => [
  msg('user', 'can you extend the cs homework 7 calendar event to 2 hours'),
  msg('somi', "Sure thing, I'll ask Seori to stretch it.\n\n• Muse: Change…: waiting for your approval in Tasks.", T),
  msg('somi', '"Muse: Change…" needs your input: Approve to add row SOMI-1 and email seori8@muse.ai', T),
];

describe('chat timeline', () => {
  it('while a task is open, its handoff and approval messages collapse into one live line that asks for you', () => {
    const approval = { code: 'approval', message: 'Approve to add row SOMI-1', choices: [{ id: 'approve', label: 'Approve and send' }] };
    const items = buildTimeline(conversation(), [task(T, 'waiting_user', { inputRequest: approval })], false);
    expect(items.map((i) => i.kind)).toEqual(['message', 'working']);
    const working = items[1];
    expect(working).toMatchObject({ kind: 'working', taskId: T, status: 'Needs your OK', needsYou: true });
    // No construct plumbing in the chat: the title loses its "Muse:" prefix.
    expect(working).toMatchObject({ detail: "Change the event 'Start CSE 311 Homework 7'" });
  });

  it('"Needs your OK" only for an approval; a question or a check says "Needs you"', () => {
    const question = { code: 'instinct_question', message: 'Which section?', choices: [{ id: 'recheck', label: 'Check again' }] };
    const item = buildTimeline(conversation(), [task(T, 'waiting_user', { inputRequest: question })], false)[1];
    expect(item).toMatchObject({ kind: 'working', status: 'Needs you', needsYou: true });
  });

  it('the live line follows real task state, including the next check time', () => {
    const waiting = buildTimeline(conversation(), [task(T, 'waiting_external', { nextCheckAt: '2026-12-02T10:05:00.000Z' })], false)[1];
    expect(waiting).toMatchObject({ kind: 'working', needsYou: false });
    expect(waiting).toMatchObject({ status: expect.stringMatching(/^Waiting for the result · checking again at /) });
    const retry = buildTimeline(conversation(), [task(T, 'running', { statusReason: 'Retrying: timeout' })], false)[1];
    expect(retry).toMatchObject({ kind: 'working', status: 'Hit a snag, retrying…' });
  });

  it('once finished, only the result shows, without the verified evidence line', () => {
    const msgs = [...conversation(), msg('somi', 'Done! I moved "Start CSE 311 Homework 7" to 1:00 to 3:00 PM.\n\n✓ Verified by Somi: SOMI-1 · row 4', T)];
    const items = buildTimeline(msgs, [task(T, 'succeeded')], false);
    expect(items.map((i) => (i.kind === 'message' ? i.text : i.kind))).toEqual([
      'can you extend the cs homework 7 calendar event to 2 hours',
      'Done! I moved "Start CSE 311 Homework 7" to 1:00 to 3:00 PM.',
    ]);
  });

  it('keeps demo and untrusted labels and failure reasons in the result', () => {
    const demo = buildTimeline([msg('somi', 'plan', 'task_demo0001'), msg('somi', 'Demo task complete. DEMO RECEIPT evt_1 — simulated.', 'task_demo0001')], [task('task_demo0001', 'succeeded')], false);
    expect(demo).toHaveLength(1);
    expect(demo[0]).toMatchObject({ kind: 'message', text: expect.stringMatching(/DEMO RECEIPT/) });
    const failed = buildTimeline([msg('somi', 'plan', T), msg('somi', 'It did not go through.\n\n✗ Failed (verified): sheet not shared', T)], [task(T, 'failed')], false);
    expect(failed[0]).toMatchObject({ kind: 'message', text: expect.stringMatching(/Failed \(verified\): sheet not shared/) });
  });

  it('a cancelled task says it stopped; replies without a task show as they are', () => {
    const items = buildTimeline([msg('user', 'Help'), msg('somi', 'I can help with…'), ...conversation().slice(1)], [task(T, 'cancelled')], false);
    expect(items.map((i) => (i.kind === 'message' ? i.text : i.kind))).toEqual(['Help', 'I can help with…', "Stopped: Change the event 'Start CSE 311 Homework 7'."]);
  });

  it('shows Thinking only while a send is in flight', () => {
    expect(buildTimeline([msg('user', 'hi')], [], true).at(-1)).toEqual({ kind: 'thinking', key: 'thinking' });
    expect(buildTimeline([msg('user', 'hi')], [], false).some((i) => i.kind === 'thinking')).toBe(false);
  });
});
