import { museSettingsComplete, sheetSettingsComplete, type MuseSettings } from '../shared/muse';
import { DEFAULT_INSTINCT_SETTINGS, type InstinctSettings } from '../shared/messages';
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
    reason: 'Calendar operations arrive in M3. Somi’s Google connection currently requests only Sheets and Gmail-send access, not Calendar.',
    capabilities: [],
  },
  {
    id: 'ed',
    label: 'Ed Discussion',
    mode: 'unsupported',
    reason: 'Posting and reply-monitoring access is unverified; feasibility work is scheduled for M4.',
    capabilities: [],
  },
];

/**
 * Instinct has no verified inbound API and no verified email intake. The
 * verified half is the shared sheet (the user's hand test, 2026-12-01). Somi
 * writes the row; the user wakes Instinct by sending the message themselves.
 */
export function instinctConnection(mode: 'demo' | 'live', settings: MuseSettings, instinct: InstinctSettings = DEFAULT_INSTINCT_SETTINGS): ConnectionInfo {
  const auto = instinct.doorbell === 'imessage';
  const base = {
    id: 'instinct',
    label: auto ? 'Instinct (iMessage + Google Sheet)' : 'Instinct (manual message + Google Sheet)',
    capabilities: ['muse.create_row', auto ? 'bridge.send_imessage' : 'bridge.manual_wake', 'muse.await_result'],
  };
  if (mode !== 'live') {
    return { ...base, mode: 'unconfigured', reason: 'Available in live mode (Settings → Mode). Demo mode never contacts Google or Instinct. No Instinct API is used.' };
  }
  if (!sheetSettingsComplete(settings)) {
    return { ...base, mode: 'unconfigured', reason: 'Set the task sheet and tab below (shared with Muse) and connect Google.' };
  }
  if (auto && !instinct.handle) {
    return { ...base, mode: 'unconfigured', reason: "Automatic doorbell selected: set Instinct's iMessage handle below, or switch back to the manual doorbell." };
  }
  if (auto) {
    return {
      ...base,
      mode: 'live',
      reason:
        `Each task needs your approval, then adds a row assigned to "instinct" to "${settings.sheetName}" and sends ${instinct.handle} one iMessage ` +
        `(task ID + row link only) from your Messages account. Messages accepting the send does not confirm delivery; an uncertain send is never repeated ` +
        `automatically. The sheet is the only reply channel; Somi never reads Messages. Somi never handles your NetID password or Duo codes.`,
    };
  }
  return {
    ...base,
    mode: 'live',
    reason:
      `Each task needs your approval, then adds a row assigned to "instinct" to "${settings.sheetName}". You send Instinct the wake message yourself ` +
      `(Somi sends no iMessage or email), then Somi checks the row every ~${settings.pollIntervalSec}s. Instinct updating a sheet row was verified by your hand test; ` +
      `automatic waking and Instinct email intake are unverified and unused. Somi never handles your NetID password or Duo codes.`,
  };
}

/**
 * Muse has no verified inbound API. The verified route is email from the
 * user's Muse-verified address plus a shared Google Sheet (docs/INTEGRATIONS.md).
 */
export function museConnection(mode: 'demo' | 'live', settings: MuseSettings): ConnectionInfo {
  const capabilities = ['muse.create_row', 'muse.send_email', 'muse.await_result'];
  if (mode === 'demo') {
    return { id: 'muse-bridge', label: 'Muse (email + Google Sheet)', mode: 'unconfigured', reason: 'Available in live mode (Settings → Mode). Demo mode never contacts Google or Muse. No Muse API key is used.', capabilities };
  }
  if (!museSettingsComplete(settings)) {
    return { id: 'muse-bridge', label: 'Muse (email + Google Sheet)', mode: 'unconfigured', reason: 'Set the spreadsheet, tab, Muse email, and your Muse-verified email below, and connect Google.', capabilities };
  }
  return {
    id: 'muse-bridge',
    label: 'Muse (email + Google Sheet)',
    mode: 'live',
    reason: `Each task needs your approval, then adds a row to "${settings.sheetName}", emails ${settings.museEmail} from ${settings.senderEmail}, and checks that row every ~${settings.pollIntervalSec}s. Muse's direct API remains unverified and unused.`,
    capabilities,
  };
}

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
