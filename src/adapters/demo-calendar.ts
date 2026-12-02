import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ExamDetails, type ActionReceipt, type AgentJob, type AgentResult } from '../shared/schemas';
import type { Clock } from '../runtime/clock';
import type { CapabilityAdapter, ReconcileResult } from './types';

/** Storage for the simulated provider; production code persists it in SQLite. */
export interface DemoEventStore {
  findByKey(idempotencyKey: string): { externalId: string; createdAt: string } | undefined;
  insert(row: { externalId: string; idempotencyKey: string; payloadJson: string; createdAt: string }): void;
}

const CreateEventInput = z.object({ event: ExamDetails, calendarRef: z.string().min(1) });

/**
 * Simulated calendar. Clearly a demo: receipts have mode "demo" and no URL,
 * and no real calendar is contacted. The external ID derives from the
 * idempotency key (like a Google client-supplied event ID), so a repeated
 * create is a no-op and reconciliation can find a create whose local
 * confirmation was lost.
 */
export class DemoCalendarAdapter implements CapabilityAdapter {
  readonly id = 'demo-calendar';
  readonly mode = 'demo' as const;
  readonly capabilities = ['calendar.create_event'];
  readonly writeCapabilities = ['calendar.create_event'];
  /** Test hook: simulate a crash after the provider write succeeds. */
  crashAfterWrite = false;

  constructor(
    private readonly store: DemoEventStore,
    private readonly clock: Clock,
  ) {}

  static externalIdFor(idempotencyKey: string): string {
    return `demoevt${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 20)}`;
  }

  async execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult> {
    if (signal.aborted) return { kind: 'failed', code: 'aborted', retryable: false, message: 'Aborted' };
    if (job.capability !== 'calendar.create_event') {
      return { kind: 'failed', code: 'unsupported_capability', retryable: false, message: job.capability };
    }
    const input = CreateEventInput.safeParse(job.input);
    if (!input.success) {
      return { kind: 'failed', code: 'invalid_input', retryable: false, message: z.prettifyError(input.error) };
    }
    if (!input.data.event.end) {
      // Never guess a duration.
      return { kind: 'needs_input', reason: 'The exam end time is unresolved.', fields: ['end'] };
    }
    const externalId = DemoCalendarAdapter.externalIdFor(job.idempotencyKey);
    if (!this.store.findByKey(job.idempotencyKey)) {
      this.store.insert({
        externalId,
        idempotencyKey: job.idempotencyKey,
        payloadJson: JSON.stringify(input.data),
        createdAt: this.clock.now().toISOString(),
      });
    }
    if (this.crashAfterWrite) throw new Error('simulated crash after provider write');
    return { kind: 'completed', output: { externalId }, receipts: [this.receipt(job.idempotencyKey, externalId)] };
  }

  async reconcile(operationId: string, _job?: AgentJob): Promise<ReconcileResult> {
    const row = this.store.findByKey(operationId);
    if (!row) return { status: 'not_found' };
    return { status: 'confirmed', receipt: this.receipt(operationId, row.externalId) };
  }

  private receipt(operationId: string, externalId: string): ActionReceipt {
    return { operationId, provider: 'demo-calendar', externalId, verifiedAt: this.clock.now().toISOString(), mode: 'demo' };
  }
}
