/**
 * What the chat shows for a list of stored messages (D-048).
 *
 * Every message stays in the database and in Tasks; the chat only shows one
 * item per task: a live "working" line while the task is open, then the
 * final result alone. Status lines come from real task state, never a timer.
 */
import type { HeadsUpView } from './heads-up';
import type { MessageView, TaskView } from './schemas';
import { TERMINAL_TASK_STATUSES } from './schemas';

export type TimelineItem =
  | { kind: 'message'; key: string; role: MessageView['role']; text: string; taskId: string | null; at: string }
  | { kind: 'working'; key: string; taskId: string; status: string; detail: string; needsYou: boolean }
  | { kind: 'thinking'; key: string }
  /** A Sera heads-up (D-052): untrusted text from Instinct, never a chat message and never sent to the model. */
  | { kind: 'heads-up'; key: string; title: string; details: string; source: string | null; hiddenNote: string | null; time: string; demo: boolean };

/** "Muse: Change the event…" → "Change the event…". Who runs it is shown on the Agents board. */
export function plainTitle(title: string): string {
  return title.replace(/^(Muse|Instinct|Seori|Sera)\s*:\s*/i, '');
}

/** Drops the code-written success evidence line; it stays in Tasks. Demo and untrusted labels are kept. */
export function resultText(content: string): string {
  return content.replace(/\n*^✓ Verified by Somi:.*$/m, '').trimEnd();
}

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const APPROVAL_CODES = new Set(['approval', 'calendar_approval']);

export function workingStatus(task: TaskView): { status: string; needsYou: boolean } {
  switch (task.status) {
    case 'queued':
      return { status: 'Getting started…', needsYou: false };
    case 'waiting_user':
      // "OK" only when it really is an approval; a question or a check just needs you.
      return { status: task.inputRequest && APPROVAL_CODES.has(task.inputRequest.code) ? 'Needs your OK' : 'Needs you', needsYou: true };
    case 'paused':
      return { status: 'Paused', needsYou: false };
    case 'waiting_external':
      return { status: task.nextCheckAt ? `Waiting for the result · checking again at ${timeOf(task.nextCheckAt)}` : 'Waiting for the result…', needsYou: false };
    default:
      return { status: task.statusReason?.startsWith('Retrying') ? 'Hit a snag, retrying…' : 'Working on it…', needsYou: false };
  }
}

function stepDetail(task: TaskView): string {
  const title = plainTitle(task.title);
  const n = task.steps.length;
  if (n < 2) return title;
  const done = task.steps.filter((s) => s.status === 'succeeded' || s.status === 'skipped').length;
  return `${title} · step ${Math.min(done + 1, n)} of ${n}`;
}

export function buildTimeline(messages: MessageView[], tasks: TaskView[], thinking: boolean, headsUps: ReadonlyArray<HeadsUpView> = []): TimelineItem[] {
  // Heads-ups interleave with messages by when Somi first saw them (oldest first).
  const pending = [...headsUps].sort((a, b) => a.seenAt.localeCompare(b.seenAt));
  const headsUpItem = (h: HeadsUpView): TimelineItem => ({
    kind: 'heads-up', key: `heads-up-${h.id}`, title: h.title, details: h.details, source: h.source, hiddenNote: h.hiddenNote, time: h.time, demo: h.demo,
  });
  const byTask = new Map(tasks.map((t) => [t.id, t]));
  const first = new Map<string, string>();
  const last = new Map<string, string>();
  for (const m of messages) {
    if (!m.taskId) continue;
    if (!first.has(m.taskId)) first.set(m.taskId, m.id);
    last.set(m.taskId, m.id);
  }

  const items: TimelineItem[] = [];
  for (const m of messages) {
    while (pending.length > 0 && pending[0]!.seenAt <= m.createdAt) items.push(headsUpItem(pending.shift()!));
    if (!m.taskId) {
      items.push({ kind: 'message', key: m.id, role: m.role, text: m.content, taskId: null, at: m.createdAt });
      continue;
    }
    const task = byTask.get(m.taskId);
    const open = task && !TERMINAL_TASK_STATUSES.includes(task.status);
    if (open) {
      if (first.get(m.taskId) === m.id) {
        items.push({ kind: 'working', key: `working-${task.id}`, taskId: task.id, ...workingStatus(task), detail: stepDetail(task) });
      }
      continue;
    }
    if (last.get(m.taskId) !== m.id) continue;
    if (task?.status === 'cancelled') {
      items.push({ kind: 'message', key: m.id, role: 'somi', text: `Stopped: ${plainTitle(task.title)}.`, taskId: task.id, at: m.createdAt });
    } else {
      items.push({ kind: 'message', key: m.id, role: m.role, text: resultText(m.content), taskId: m.taskId, at: m.createdAt });
    }
  }
  for (const h of pending) items.push(headsUpItem(h));
  if (thinking) items.push({ kind: 'thinking', key: 'thinking' });
  return items;
}
