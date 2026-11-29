import type { CharacterState, TaskStatus } from './schemas';

/**
 * Character state derives only from observed workflow state (SOMI_DESIGN.md §5):
 * no timers, no decorative "thinking" loops. Long external waits are a quiet
 * `waiting` state. Priority: needs-input > planning > working > waiting > error > idle.
 */
export function deriveCharacterState(
  tasks: ReadonlyArray<{ status: TaskStatus; updatedAt: string }>,
  planning: boolean,
): CharacterState {
  const has = (s: TaskStatus) => tasks.some((t) => t.status === s);
  if (has('waiting_user')) return 'needs-input';
  if (planning) return 'planning';
  if (has('running') || has('queued')) return 'working';
  if (has('waiting_external')) return 'waiting';
  const latest = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (latest?.status === 'failed') return 'error';
  return 'idle';
}
