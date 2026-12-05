import { connectionTestInstruction, newMuseTaskId, type MuseScope } from '../adapters/muse-bridge';
import { FAST_POLL_SEC, MAX_INSTRUCTION_LENGTH, type BridgeAgent, type MuseSettings } from '../shared/muse';
import type { InstinctSettings } from '../shared/messages';
import type { Plan } from './demo-planner';
import type { MoneyDetails } from '../shared/money';

export type MuseIntent = { kind: 'connection_test' } | { kind: 'general'; instruction: string } | { kind: 'invalid'; reason: string };
export type BridgeIntent = { agent: BridgeAgent; intent: MuseIntent };

/** Deterministic intent matching for the Muse bridge (no model involved). */
export function parseMuseIntent(text: string): MuseIntent | null {
  return parseAgentIntent(text, 'muse', 'Muse');
}

/** "Test Instinct connection", "Ask Sera to …", "Ask Instinct to …". Sera is Instinct's presentation name. */
export function parseInstinctIntent(text: string): MuseIntent | null {
  return parseAgentIntent(text, '(?:instinct|sera)', 'Instinct');
}

export function parseBridgeIntent(text: string): BridgeIntent | null {
  const muse = parseMuseIntent(text);
  if (muse) return { agent: 'muse', intent: muse };
  const instinct = parseInstinctIntent(text);
  return instinct ? { agent: 'instinct', intent: instinct } : null;
}

function parseAgentIntent(text: string, name: string, label: string): MuseIntent | null {
  const t = text.trim();
  const test = new RegExp(`^(run |send )?(a )?(test|check)( the)? ${name}( connection)?( test)?[.!]?$|^${name} connection test[.!]?$`, 'i');
  if (test.test(t)) return { kind: 'connection_test' };
  const m = new RegExp(`^(?:ask|tell)\\s+${name}\\s+(?:to\\s+)?([\\s\\S]+)$`, 'i').exec(t) ?? new RegExp(`^${name}:\\s*([\\s\\S]+)$`, 'i').exec(t);
  if (!m?.[1]) return null;
  const instruction = m[1].trim();
  if (instruction.length < 3) return { kind: 'invalid', reason: `The instruction for ${label} is too short.` };
  if (instruction.length > MAX_INSTRUCTION_LENGTH) {
    return { kind: 'invalid', reason: `Instructions for ${label} are limited to ${MAX_INSTRUCTION_LENGTH} characters.` };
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
  opts: { readOnly?: boolean; money?: MoneyDetails } = {},
): Plan {
  const museTaskId = newMuseTaskId(now, randomBytes);
  const nonce = intent.kind === 'connection_test' ? `SOMI-ACK-${randomBytes(4).toString('hex').toUpperCase()}` : undefined;
  const instruction = intent.kind === 'connection_test' ? connectionTestInstruction(nonce!) : intent.instruction;
  const scope: MuseScope = {
    agent: 'muse',
    museTaskId,
    kind: intent.kind,
    instruction,
    nonce,
    spreadsheetId: settings.spreadsheetId,
    sheetName: settings.sheetName,
    museEmail: settings.museEmail,
    senderEmail: settings.senderEmail,
    ...(opts.readOnly ? { readOnly: true } : {}),
    ...(opts.money ? { money: opts.money } : {}),
    pollIntervalSec: settings.pollIntervalSec,
    expiryHours: settings.expiryHours,
  };
  const firstCheckMs = Math.min(settings.pollIntervalSec, FAST_POLL_SEC) * 1000;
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

/**
 * Plans an Instinct task: same sheet and columns as Muse, assigned_to =
 * "instinct", no email. The doorbell is frozen into the scope: manual (the
 * user sends the wake message and says so) or one iMessage from this Mac.
 */
export function planInstinctTask(
  intent: Exclude<MuseIntent, { kind: 'invalid' }>,
  settings: MuseSettings & { spreadsheetId: string; sheetName: string },
  now: Date,
  randomBytes: (n: number) => Buffer,
  doorbell: InstinctSettings = { doorbell: 'manual', handle: null },
  opts: { readOnly?: boolean; money?: MoneyDetails } = {},
): Plan {
  const imessageTo = doorbell.doorbell === 'imessage' && doorbell.handle ? doorbell.handle : undefined;
  const museTaskId = newMuseTaskId(now, randomBytes);
  const nonce = intent.kind === 'connection_test' ? `SOMI-ACK-${randomBytes(4).toString('hex').toUpperCase()}` : undefined;
  const instruction = intent.kind === 'connection_test' ? connectionTestInstruction(nonce!, 'instinct') : intent.instruction;
  const scope: MuseScope = {
    agent: 'instinct',
    museTaskId,
    kind: intent.kind,
    instruction,
    nonce,
    spreadsheetId: settings.spreadsheetId,
    sheetName: settings.sheetName,
    ...(imessageTo ? { imessageTo } : {}),
    ...(opts.readOnly ? { readOnly: true } : {}),
    ...(opts.money ? { money: opts.money } : {}),
    pollIntervalSec: settings.pollIntervalSec,
    expiryHours: settings.expiryHours,
  };
  const firstCheckMs = Math.min(settings.pollIntervalSec, FAST_POLL_SEC) * 1000;
  const wakeStep = imessageTo
    ? { capability: 'bridge.send_imessage', title: `Send Instinct the wake iMessage (${imessageTo})`, owner: 'instinct' as const, connectionId: 'instinct', input: { scope }, delayMs: 0 }
    : { capability: 'bridge.manual_wake', title: 'You send Instinct the wake message', owner: 'instinct' as const, connectionId: 'local', input: { scope }, delayMs: 0 };
  return {
    kind: 'task',
    taskKind: intent.kind === 'connection_test' ? 'instinct_connection_test' : 'instinct_task',
    title:
      intent.kind === 'connection_test' ? `Instinct connection test (${museTaskId})` : `Sera: ${instruction.slice(0, 60)}${instruction.length > 60 ? '…' : ''}`,
    reply: imessageTo
      ? `I've prepared Instinct task ${museTaskId}. Nothing has been written or sent yet — review it in Tasks and approve to add the row ` +
        `to "${settings.sheetName}" and send ${imessageTo} one iMessage (task ID + row link) from your Messages account.`
      : `I've prepared Instinct task ${museTaskId}. Nothing has been written yet — review it in Tasks and approve to add the row ` +
        `to "${settings.sheetName}". Then I'll show you a short message to send Instinct yourself; I don't message Instinct.`,
    grantScopes: [],
    connectionMode: 'live',
    resourceScope: museResourceScope(scope),
    steps: [
      { capability: 'muse.approve_dispatch', title: 'Wait for your approval to dispatch', owner: 'instinct', connectionId: 'local', input: { scope }, delayMs: 0 },
      { capability: 'muse.create_row', title: `Add row ${museTaskId} to the task sheet`, owner: 'instinct', connectionId: 'instinct', input: { scope }, delayMs: 0 },
      wakeStep,
      { capability: 'muse.await_result', title: 'Check the row for Instinct’s result', owner: 'instinct', connectionId: 'instinct', input: { scope }, delayMs: firstCheckMs },
    ],
  };
}

/** The resource an approval covers. Instinct approvals never cover email. */
export function museResourceScope(scope: Pick<MuseScope, 'agent' | 'spreadsheetId' | 'sheetName' | 'museEmail' | 'senderEmail' | 'imessageTo'>): string {
  if (scope.agent === 'instinct') return `${scope.spreadsheetId}|${scope.sheetName}|instinct${scope.imessageTo ? `|imessage:${scope.imessageTo}` : ''}`;
  return `${scope.spreadsheetId}|${scope.sheetName}|${(scope.museEmail ?? '').toLowerCase()}|${(scope.senderEmail ?? '').toLowerCase()}`;
}
