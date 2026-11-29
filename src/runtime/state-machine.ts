import type { TaskStatus } from '../shared/schemas';

/** Allowed task transitions (SOMI_DESIGN.md §10). Terminal states have none. */
const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  queued: ['running', 'paused', 'cancelled'],
  running: ['waiting_external', 'waiting_user', 'paused', 'succeeded', 'failed', 'cancelled'],
  waiting_external: ['running', 'waiting_user', 'paused', 'failed', 'cancelled'],
  waiting_user: ['queued', 'paused', 'cancelled'],
  paused: ['queued', 'cancelled'],
  succeeded: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(from: TaskStatus, to: TaskStatus) {
    super(`Invalid task transition ${from} → ${to}`);
  }
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
