import type { ActionReceipt, AgentJob, AgentResult, ConnectionMode } from '../shared/schemas';

export interface ReconcileResult {
  status: 'confirmed' | 'not_found' | 'unknown';
  receipt?: ActionReceipt;
}

/** SOMI_DESIGN.md §8. Built-in workers and third-party agents share this boundary. */
export interface CapabilityAdapter {
  id: string;
  mode: ConnectionMode;
  capabilities: string[];
  /** Capabilities that produce external effects and must go through the effect journal. */
  writeCapabilities: string[];
  execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult>;
  reconcile(operationId: string): Promise<ReconcileResult>;
}
