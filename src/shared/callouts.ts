import { constructOfTask, type TaskLike } from './expression';
import type { CalloutEvent, CalloutKind, TaskStatus } from './schemas';

export interface CalloutTask extends TaskLike {
  title: string;
  status: TaskStatus;
  inputRequest: { code: string } | null;
}

function kindOf(t: CalloutTask): CalloutKind | null {
  if (t.status === 'succeeded') return 'done';
  if (t.status === 'failed') return 'failed';
  if (t.status === 'waiting_user') return t.inputRequest?.code === 'duo_wait' ? 'duo' : 'needs-you';
  return null;
}

/** One id per real event; a new input request on the same task is a new event. */
export function eventId(t: CalloutTask): string {
  return `${t.id}:${t.status}${t.status === 'waiting_user' && t.inputRequest ? `:${t.inputRequest.code}` : ''}`;
}

/**
 * Callout events between two consecutive task snapshots. The first snapshot
 * of a session (prev = null) is only a baseline, so nothing that happened
 * before launch is re-announced.
 */
export function detectCallouts(prev: ReadonlyArray<CalloutTask> | null, next: ReadonlyArray<CalloutTask>, now: string): CalloutEvent[] {
  if (prev === null) return [];
  const before = new Map(prev.map((t) => [t.id, eventId(t)]));
  const events: CalloutEvent[] = [];
  for (const t of next) {
    const kind = kindOf(t);
    if (!kind) continue;
    const id = eventId(t);
    if (before.get(t.id) === id) continue;
    events.push({ id, kind, taskId: t.id as CalloutEvent['taskId'], title: t.title, agent: constructOfTask(t), at: now });
  }
  return events;
}
