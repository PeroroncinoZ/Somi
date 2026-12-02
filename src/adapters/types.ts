import type { ActionReceipt, AgentJob, AgentResult, ConnectionMode } from '../shared/schemas';

export interface ReconcileResult {
  status: 'confirmed' | 'not_found' | 'unknown';
  receipt?: ActionReceipt;
  /** Step output equivalent to a successful execute, when confirmed. */
  output?: unknown;
}

/** SOMI_DESIGN.md §8. Built-in workers and third-party agents share this boundary. */
export interface CapabilityAdapter {
  id: string;
  mode: ConnectionMode;
  capabilities: string[];
  /** Capabilities that produce external effects and must go through the effect journal. */
  writeCapabilities: string[];
  execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult>;
  /**
   * Determines whether an earlier write with this idempotency key took
   * effect. Return 'unknown' only when it cannot be determined; throw on a
   * transient error so the runtime retries reconciliation later.
   */
  reconcile(operationId: string, job: AgentJob): Promise<ReconcileResult>;
}

/**
 * Thrown by an adapter when a write may or may not have taken effect
 * (timeout, connection reset, 5xx). The runtime records the effect as
 * unknown and reconciles before any retry — it never blindly resends.
 */
export class UncertainOutcomeError extends Error {
  override readonly name = 'UncertainOutcomeError';
}
