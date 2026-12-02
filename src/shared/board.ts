import { constructOfOwner, constructOfTask, type Construct } from './expression';
import type { ConnectionInfo, TaskStatus } from './schemas';

/**
 * Control board model: which part of Somi holds each task right now — Somi's
 * core (planner and built-in workers) or the Seori (Muse) / Sera (Instinct)
 * constructs — plus each construct's last finished task and connection.
 * Derived only from runtime state.
 */
export type Lane = 'core' | Construct;

export interface BoardTask {
  taskId: string;
  title: string;
  status: TaskStatus;
  step: string | null;
  owner: string | null;
  nextCheckAt: string | null;
  inputCode: string | null;
  updatedAt: string;
}

export interface ConstructLane {
  active: BoardTask[];
  last: BoardTask | null;
  connection: ConnectionInfo | null;
}

export interface Board {
  core: { active: BoardTask[]; planning: boolean };
  seori: ConstructLane;
  sera: ConstructLane;
  /** Lanes holding an active task, most recently updated first. */
  onTask: Lane[];
}

interface TaskInput {
  id: string;
  title: string;
  status: TaskStatus;
  updatedAt: string;
  nextCheckAt: string | null;
  inputRequest: { code: string } | null;
  steps: ReadonlyArray<{ owner: string; status: string; title: string }>;
}

export const CONNECTION_ID: Record<Construct, string> = { seori: 'muse-bridge', sera: 'instinct' };
const TERMINAL: ReadonlySet<TaskStatus> = new Set(['succeeded', 'failed', 'cancelled']);

export function buildBoard(input: { tasks: ReadonlyArray<TaskInput>; connections: ReadonlyArray<ConnectionInfo>; characterState: string }): Board {
  const board: Board = {
    core: { active: [], planning: input.characterState === 'planning' },
    seori: { active: [], last: null, connection: input.connections.find((c) => c.id === CONNECTION_ID.seori) ?? null },
    sera: { active: [], last: null, connection: input.connections.find((c) => c.id === CONNECTION_ID.sera) ?? null },
    onTask: [],
  };
  const newest = new Map<Lane, string>();
  for (const t of input.tasks) {
    const cur = t.steps.find((s) => s.status !== 'succeeded' && s.status !== 'skipped') ?? null;
    const view: BoardTask = {
      taskId: t.id,
      title: t.title,
      status: t.status,
      step: cur?.title ?? null,
      owner: cur?.owner ?? null,
      nextCheckAt: t.nextCheckAt,
      inputCode: t.inputRequest?.code ?? null,
      updatedAt: t.updatedAt,
    };
    if (TERMINAL.has(t.status)) {
      const c = constructOfTask(t);
      if (c && (!board[c].last || board[c].last.updatedAt < t.updatedAt)) board[c].last = view;
      continue;
    }
    const lane: Lane = (cur && constructOfOwner(cur.owner)) || 'core';
    board[lane].active.push(view);
    if ((newest.get(lane) ?? '') < t.updatedAt) newest.set(lane, t.updatedAt);
  }
  for (const lane of ['core', 'seori', 'sera'] as const) board[lane].active.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  board.onTask = [...newest.entries()].sort((a, b) => b[1].localeCompare(a[1])).map(([lane]) => lane);
  return board;
}
