import type { ConnectionInfo } from '../shared/schemas';
import type { CapabilityAdapter } from './types';

/**
 * Connection registry. Every integration declares a truthful mode and reason
 * (SOMI_DESIGN.md §4). Unverified products stay unsupported until an official
 * interface has been documented and exercised (docs/INTEGRATIONS.md).
 */
export const STATIC_CONNECTIONS: ConnectionInfo[] = [
  {
    id: 'model-provider',
    label: 'Language model',
    mode: 'unconfigured',
    reason: 'Live planning arrives in M2. Demo mode uses a deterministic planner and sends nothing to any provider.',
    capabilities: [],
  },
  {
    id: 'google-calendar',
    label: 'Google Calendar',
    mode: 'unconfigured',
    reason: 'OAuth and event creation are implemented in M3. No Google account is connected.',
    capabilities: [],
  },
  {
    id: 'ed',
    label: 'Ed Discussion',
    mode: 'unsupported',
    reason: 'Posting and reply-monitoring access is unverified; feasibility work is scheduled for M4.',
    capabilities: [],
  },
  {
    id: 'instinct',
    label: 'Instinct',
    mode: 'unsupported',
    reason: 'No verified inbound task API (submit/status/result). Adapter disabled.',
    capabilities: [],
  },
  {
    id: 'muse',
    label: 'Muse',
    mode: 'unsupported',
    reason: 'Muse connectors are outbound; no verified API lets Somi dispatch jobs to Muse. Adapter disabled.',
    capabilities: [],
  },
];

export function adapterConnection(adapter: CapabilityAdapter, label: string, reason: string): ConnectionInfo {
  return { id: adapter.id, label, mode: adapter.mode, reason, capabilities: [...adapter.capabilities] };
}

export class AdapterRegistry {
  private readonly byCapability = new Map<string, CapabilityAdapter>();
  constructor(readonly adapters: CapabilityAdapter[]) {
    for (const a of adapters) for (const c of a.capabilities) this.byCapability.set(c, a);
  }
  forCapability(capability: string): CapabilityAdapter | undefined {
    return this.byCapability.get(capability);
  }
  byId(id: string): CapabilityAdapter | undefined {
    return this.adapters.find((a) => a.id === id);
  }
}
