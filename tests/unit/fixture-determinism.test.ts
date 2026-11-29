import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FixtureAcademicAdapter } from '../../src/adapters/fixture-academic';
import { ManualClock } from '../../src/runtime/clock';
import { drain, openRuntime, taskStatus, tempDir } from '../helpers';

const expected = JSON.parse(readFileSync(join(__dirname, '../fixtures/demo-exam.expected.json'), 'utf8'));
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const job = (capability: string, input: Record<string, unknown> = {}) => ({
  taskId: 'task_00000001', stepId: 'step_00000003', capability, input, connectionId: 'demo-academic',
  permissionGrantIds: [], idempotencyKey: 'k'.repeat(64), deadlineAt: '2026-01-20T17:01:00.000Z',
});

describe('deterministic demo fixtures', () => {
  it('fixture academic adapter returns identical structured output on every run', async () => {
    const outputs = [];
    for (let i = 0; i < 5; i++) {
      const adapter = new FixtureAcademicAdapter(new ManualClock());
      outputs.push(await adapter.execute(job('academic.extract_exam_details'), new AbortController().signal));
    }
    for (const o of outputs) expect(o).toEqual(outputs[0]);
    expect(outputs[0]).toEqual({ kind: 'completed', output: expected.examDetails, receipts: [] });
  });

  it('the whole demo exam workflow produces the same task output on every run', async () => {
    const results: unknown[] = [];
    for (let run = 0; run < 3; run++) {
      const { dir, cleanup } = tempDir();
      cleanups.push(cleanup);
      const clock = new ManualClock('2026-01-20T17:00:00.000Z');
      const rt = openRuntime(dir, clock);
      rt.engine.start();
      const { taskId } = await rt.engine.handleChat('Show a demo exam task');
      await drain(rt, clock);
      expect(taskStatus(rt, taskId!)).toBe('succeeded');
      results.push(rt.engine.snapshot().tasks[0]!.output);
      await rt.close();
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect(results[0]).toEqual(expected);
  });
});
