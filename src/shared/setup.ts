/**
 * First-run setup checklist (M7). Each item's status is derived from the
 * state main already publishes; nothing here reads secrets or calls out.
 */
import { z } from 'zod';
import type { AppState } from './schemas';

export const SETUP_ITEMS = ['claude', 'elevenlabs', 'google', 'sheet', 'doorbell', 'microphone', 'messages'] as const;
export const SetupItemId = z.enum(SETUP_ITEMS);
export type SetupItemId = z.infer<typeof SetupItemId>;

export const SetupSettings = z.object({
  /** The checklist was finished or closed; it no longer opens by itself. */
  done: z.boolean(),
  skipped: z.array(SetupItemId).max(SETUP_ITEMS.length),
});
export type SetupSettings = z.infer<typeof SetupSettings>;
export const DEFAULT_SETUP: SetupSettings = { done: false, skipped: [] };

export type SetupStatus = 'live' | 'demo' | 'unconfigured';
export interface SetupItem {
  id: SetupItemId;
  label: string;
  status: SetupStatus;
  /** One plain sentence: what it is now, or what to do. */
  detail: string;
  /** Where "Set up" goes (always Settings; the section is named here). */
  where: string;
  skipped: boolean;
}

/** Live when configured and the app runs live; demo when configured in demo mode; otherwise unconfigured. */
function mode(configured: boolean, live: boolean): SetupStatus {
  return !configured ? 'unconfigured' : live ? 'live' : 'demo';
}

export function setupItems(state: AppState): SetupItem[] {
  const { shell, snapshot } = state;
  const live = shell.effectiveMode === 'live';
  const prefs = snapshot?.preferences;
  const skipped = new Set(prefs?.setup.skipped ?? []);
  const sheetSet = Boolean(prefs?.muse.spreadsheetId && prefs.muse.sheetName);
  const doorbell = prefs?.instinct;
  const imessage = doorbell?.doorbell === 'imessage';
  const mic = shell.voice.mic;
  const items: Omit<SetupItem, 'skipped'>[] = [
    {
      id: 'claude',
      label: 'Claude API key',
      status: mode(shell.model.configured, live),
      detail: shell.model.configured ? 'A key is stored (encrypted with your macOS Keychain).' : 'Without it Somi understands only fixed commands.',
      where: 'Settings → Model',
    },
    {
      id: 'elevenlabs',
      label: 'ElevenLabs API key (voice)',
      status: shell.voice.keyConfigured ? (live ? 'live' : 'demo') : 'unconfigured',
      detail: shell.voice.keyConfigured ? 'A key is stored. Push-to-talk and spoken replies use it.' : 'Optional. Typing always works without voice.',
      where: 'Settings → Voice',
    },
    {
      id: 'google',
      label: 'Google account',
      status: mode(shell.google.connected, live),
      detail: shell.google.connected ? 'Connected. Somi uses it for the task sheet and Muse emails.' : 'Needed for Seori (Muse), Sera (Instinct) and heads-ups.',
      where: 'Settings → Muse bridge',
    },
    {
      id: 'sheet',
      label: 'Task sheet',
      status: mode(sheetSet, live),
      detail: sheetSet ? 'Set.' : 'The shared Google Sheet where Somi writes agent tasks.',
      where: 'Settings → Muse bridge',
    },
    {
      id: 'doorbell',
      label: 'Instinct doorbell',
      status: mode(Boolean(doorbell && (!imessage || doorbell.handle)), live),
      detail: imessage
        ? doorbell?.handle
          ? 'Somi sends Sera one iMessage per task.'
          : "Add Sera's iMessage handle so Somi can wake her itself; until then you send the wake message."
        : 'Manual: you send Sera the wake message yourself (Copy, then "I sent it").',
      where: 'Settings → Instinct doorbell',
    },
    {
      id: 'microphone',
      label: 'Microphone permission',
      status: mic === 'granted' ? (live ? 'live' : 'demo') : 'unconfigured',
      detail:
        mic === 'granted'
          ? 'Allowed. Somi listens only while you hold push-to-talk.'
          : mic === 'denied' || mic === 'restricted'
            ? 'Denied. Turn on Somi in System Settings → Privacy & Security → Microphone.'
            : 'macOS asks the first time you hold push-to-talk.',
      where: 'Settings → Voice',
    },
    {
      id: 'messages',
      label: 'Messages permission (automatic doorbell)',
      status: imessage && doorbell?.handle ? (live ? 'live' : 'demo') : 'unconfigured',
      detail: imessage
        ? 'macOS asks once, the first time Somi sends the wake message. Somi cannot check this permission without sending.'
        : 'Only needed if you choose the iMessage doorbell.',
      where: 'Settings → Instinct doorbell',
    },
  ];
  return items.map((i) => ({ ...i, skipped: skipped.has(i.id) }));
}
