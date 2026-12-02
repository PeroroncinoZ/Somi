import type { CharacterState, TaskStatus } from './schemas';

/**
 * Which face the companion shows. Derived only from real task/app state:
 * the character state the runtime computed, the active tasks, and which
 * successful tasks the user hasn't looked at yet. No timers.
 */
export type Expression = 'calm' | 'look' | 'many' | 'aside' | 'wide' | 'error' | 'smug' | 'speaking' | 'listening';

/** Seori (Muse) and Sera (Instinct) are presentation names for constructs inside Somi. */
export type Construct = 'seori' | 'sera';

export interface TaskLike {
  id: string;
  status: TaskStatus;
  steps: ReadonlyArray<{ owner: string; status: string }>;
}

const ACTIVE: ReadonlySet<TaskStatus> = new Set(['queued', 'running', 'waiting_external', 'waiting_user']);

/**
 * Worker behind a step, from its owner label (src/agents/workers.ts labels;
 * a unit test keeps the two in sync). The renderer can't import src/agents.
 */
export function workerOfOwner(owner: string): 'muse' | 'instinct' | 'other' {
  if (/^Muse\b/.test(owner)) return 'muse';
  if (/^Instinct\b/.test(owner)) return 'instinct';
  return 'other';
}

export function constructOfOwner(owner: string): Construct | null {
  const w = workerOfOwner(owner);
  return w === 'muse' ? 'seori' : w === 'instinct' ? 'sera' : null;
}

function currentStep(task: TaskLike) {
  return task.steps.find((s) => s.status !== 'succeeded' && s.status !== 'skipped') ?? null;
}

/** The construct a task belongs to: its current step, else the last external step it used. */
export function constructOfTask(task: TaskLike): Construct | null {
  const cur = currentStep(task);
  if (cur) return constructOfOwner(cur.owner);
  for (let i = task.steps.length - 1; i >= 0; i--) {
    const step = task.steps[i];
    const c = step ? constructOfOwner(step.owner) : null;
    if (c) return c;
  }
  return null;
}

/** Constructs that surface on the companion: those whose task is active right now. */
export function activeConstructs(tasks: ReadonlyArray<TaskLike>): Construct[] {
  const out = new Set<Construct>();
  for (const t of tasks) {
    if (!ACTIVE.has(t.status)) continue;
    const step = currentStep(t);
    const c = step ? constructOfOwner(step.owner) : null;
    if (c) out.add(c);
  }
  return (['seori', 'sera'] as const).filter((c) => out.has(c));
}

function distinctActiveWorkers(tasks: ReadonlyArray<TaskLike>): number {
  const owners = new Set<string>();
  for (const t of tasks) {
    if (!ACTIVE.has(t.status)) continue;
    const step = currentStep(t);
    if (step) owners.add(step.owner);
  }
  return owners.size;
}

export function deriveExpression(input: {
  characterState: CharacterState;
  tasks: ReadonlyArray<TaskLike>;
  unseenDone: ReadonlyArray<string>;
}): Expression {
  const { characterState, tasks, unseenDone } = input;
  switch (characterState) {
    case 'idle':
      return unseenDone.some((id) => tasks.some((t) => t.id === id && t.status === 'succeeded')) ? 'smug' : 'calm';
    case 'planning':
      return 'look';
    case 'working':
      return distinctActiveWorkers(tasks) >= 2 ? 'many' : 'look';
    case 'waiting':
      return 'aside';
    case 'needs-input':
      return 'wide';
    case 'error':
      return 'error';
    case 'speaking':
      return 'speaking';
    case 'listening':
      return 'listening';
  }
}
