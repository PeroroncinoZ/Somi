import { connectionTestInstruction, newMuseTaskId, type MuseScope } from '../adapters/muse-bridge';
import { MAX_INSTRUCTION_LENGTH, type MuseSettings } from '../shared/muse';
import type { Plan } from './demo-planner';

export type MuseIntent = { kind: 'connection_test' } | { kind: 'general'; instruction: string } | { kind: 'invalid'; reason: string };

/** Deterministic intent matching for the Muse bridge (no model involved). */
export function parseMuseIntent(text: string): MuseIntent | null {
  const t = text.trim();
  if (/^(run |send )?(a )?(test|check)( the)? muse( connection)?( test)?[.!]?$|^muse connection test[.!]?$/i.test(t)) {
    return { kind: 'connection_test' };
  }
  const m = /^(?:ask|tell)\s+muse\s+(?:to\s+)?([\s\S]+)$/i.exec(t) ?? /^muse:\s*([\s\S]+)$/i.exec(t);
  if (!m?.[1]) return null;
  const instruction = m[1].trim();
  if (instruction.length < 3) return { kind: 'invalid', reason: 'The instruction for Muse is too short.' };
  if (instruction.length > MAX_INSTRUCTION_LENGTH) {
    return { kind: 'invalid', reason: `Instructions for Muse are limited to ${MAX_INSTRUCTION_LENGTH} characters.` };
  }
  return { kind: 'general', instruction };
}

/**
 * Plans a Muse task. The scope (sheet, addresses, instruction, task ID) is
 * frozen here; the user approves exactly this scope before anything is sent.
 */
export function planMuseTask(
  intent: Exclude<MuseIntent, { kind: 'invalid' }>,
  settings: MuseSettings & { spreadsheetId: string; sheetName: string; museEmail: string; senderEmail: string },
  now: Date,
  randomBytes: (n: number) => Buffer,
): Plan {
  const museTaskId = newMuseTaskId(now, randomBytes);
  const nonce = intent.kind === 'connection_test' ? `SOMI-ACK-${randomBytes(4).toString('hex').toUpperCase()}` : undefined;
  const instruction = intent.kind === 'connection_test' ? connectionTestInstruction(nonce!) : intent.instruction;
  const scope: MuseScope = {
    museTaskId,
    kind: intent.kind,
    instruction,
    nonce,
    spreadsheetId: settings.spreadsheetId,
    sheetName: settings.sheetName,
    museEmail: settings.museEmail,
    senderEmail: settings.senderEmail,
    pollIntervalSec: settings.pollIntervalSec,
    expiryHours: settings.expiryHours,
  };
  const firstCheckMs = Math.min(settings.pollIntervalSec, 30) * 1000;
  return {
    kind: 'task',
    taskKind: intent.kind === 'connection_test' ? 'muse_connection_test' : 'muse_task',
    title: intent.kind === 'connection_test' ? `Muse connection test (${museTaskId})` : `Muse: ${instruction.slice(0, 60)}${instruction.length > 60 ? '…' : ''}`,
    reply:
      `I've prepared Muse task ${museTaskId}. Nothing has been sent yet — review it in Tasks and approve to add the row ` +
      `to "${settings.sheetName}" and email ${settings.museEmail} from ${settings.senderEmail}.`,
    grantScopes: [],
    connectionMode: 'live',
    resourceScope: museResourceScope(scope),
    steps: [
      { capability: 'muse.approve_dispatch', title: 'Wait for your approval to dispatch', owner: 'muse', connectionId: 'local', input: { scope }, delayMs: 0 },
      { capability: 'muse.create_row', title: `Add row ${museTaskId} to the task sheet`, owner: 'muse', connectionId: 'muse-bridge', input: { scope }, delayMs: 0 },
      { capability: 'muse.send_email', title: `Email Muse (${settings.museEmail})`, owner: 'muse', connectionId: 'muse-bridge', input: { scope }, delayMs: 0 },
      { capability: 'muse.await_result', title: 'Check the row for Muse’s result', owner: 'muse', connectionId: 'muse-bridge', input: { scope }, delayMs: firstCheckMs },
    ],
  };
}

export function museResourceScope(scope: Pick<MuseScope, 'spreadsheetId' | 'sheetName' | 'museEmail' | 'senderEmail'>): string {
  return `${scope.spreadsheetId}|${scope.sheetName}|${scope.museEmail.toLowerCase()}|${scope.senderEmail.toLowerCase()}`;
}
