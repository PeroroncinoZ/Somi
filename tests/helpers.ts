import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '../src/runtime/clock';
import { sequentialIds } from '../src/runtime/ids';
import { createRuntime, type Runtime } from '../src/runtime/runtime';
import type { DesktopBridge } from '../src/runtime/engine';
import type { DesktopRequest } from '../src/shared/desktop';

export const PACING = { stepDelayMs: 1000, replyDelayMs: 5000 };

export function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'somi-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export class FakeDesktop implements DesktopBridge {
  calls: DesktopRequest[] = [];
  async execute(request: DesktopRequest) {
    this.calls.push(request);
    return { ok: true as const, detail: `Would open ${request.tool === 'open_url' ? request.url : request.app}`, dryRun: true };
  }
}

/** Deterministic byte source for Muse task IDs and nonces. */
export function seqBytes(): (n: number) => Buffer {
  let k = 0;
  return (n) => createHash('sha256').update(String(k++)).digest().subarray(0, n);
}

export function openLiveRuntime(
  dir: string,
  clock: ManualClock,
  google: import('./fake-google').FakeGoogle,
  ids = sequentialIds(),
  messages?: import('./fake-messages').FakeMessages,
  model?: import('./fake-model').FakeModel,
): Runtime {
  return createRuntime({
    dataDir: dir, clock, ids, desktop: new FakeDesktop(), google, messages, model, mode: 'live', pacing: PACING,
    autoSchedule: false, random: () => 0.5, randomBytes: seqBytes(),
  });
}

export function openRuntime(dir: string, clock: ManualClock, ids = sequentialIds(), desktop = new FakeDesktop()): Runtime {
  return createRuntime({ dataDir: dir, clock, ids, desktop, pacing: PACING, autoSchedule: false });
}

/** Advances the manual clock in steps, running due work, until idle or limit. */
export async function drain(rt: Runtime, clock: ManualClock, { stepMs = 500, maxMs = 60_000 } = {}): Promise<void> {
  for (let elapsed = 0; elapsed <= maxMs; elapsed += stepMs) {
    await rt.engine.runDueWork();
    clock.advance(stepMs);
  }
}

export function taskStatus(rt: Runtime, taskId: string) {
  return rt.engine.repository.getTask(taskId)?.status;
}

export function count(rt: Runtime, sql: string, ...params: (string | number)[]): number {
  return (rt.db.prepare(sql).get(...params) as { n: number }).n;
}
