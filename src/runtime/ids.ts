import { createHash, randomUUID } from 'node:crypto';

export type IdGenerator = (prefix: string) => string;

export const randomIds: IdGenerator = (prefix) => `${prefix}_${randomUUID()}`;

/** Deterministic generator for tests and fixtures: prefix_00000001, … */
export function sequentialIds(): IdGenerator {
  const counters = new Map<string, number>();
  return (prefix) => {
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    return `${prefix}_${String(n).padStart(8, '0')}`;
  };
}

/**
 * Stable idempotency key for an external effect: derived from operation
 * identity (task, step, capability) so a retry or restart reuses it.
 */
export function idempotencyKey(taskId: string, stepId: string, capability: string): string {
  return createHash('sha256').update(`${taskId}\u0000${stepId}\u0000${capability}`).digest('hex');
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
