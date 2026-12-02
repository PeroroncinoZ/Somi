/**
 * What the chat shows for a list of stored messages (D-048).
 *
 * Every message stays in the database and in Tasks; the chat only shows one
 * item per task: a live "working" line while the task is open, then the
 * final result alone. Status lines come from real task state, never a timer.
 */
import type { MessageView, TaskView } from './schemas';
import { TERMINAL_TASK_STATUSES } from './schemas';

export type TimelineItem =
  | { kind: 'message'; key: string; role: MessageView['role']; text: string; taskId: string | null }
  | { kind: 'working'; key: string; taskId: string; status: string; detail: string; needsYou: boolean }
  | { kind: 'thinking'; key: string };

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

export function workingStatus(task: TaskView): { status: string; needsYou: boolean } {
  switch (task.status) {
    case 'queued':
      return { status: 'Getting started…', needsYou: false };
    case 'waiting_user':
      return { status: 'Needs your OK', needsYou: true };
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

export function buildTimeline(messages: MessageView[], tasks: TaskView[], thinking: boolean): TimelineItem[] {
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
    if (!m.taskId) {
      items.push({ kind: 'message', key: m.id, role: m.role, text: m.content, taskId: null });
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
      items.push({ kind: 'message', key: m.id, role: 'somi', text: `Stopped: ${plainTitle(task.title)}.`, taskId: task.id });
    } else {
      items.push({ kind: 'message', key: m.id, role: m.role, text: resultText(m.content), taskId: m.taskId });
    }
  }
  if (thinking) items.push({ kind: 'thinking', key: 'thinking' });
  return items;
}
