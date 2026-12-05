/**
 * Muse email/Sheets bridge (live adapter). Muse has no verified inbound API;
 * the verified interface is: the user's Muse-verified email address sends
 * Muse an email that points at a row in a Google Sheet, Muse performs the
 * row's instruction, updates the row, and replies by email.
 *
 * The same adapter serves Instinct (SOMI_DESIGN.md §4b): same sheet and
 * columns, assigned_to = "instinct", and no email. The user wakes Instinct
 * by sending a wake message themselves (manual doorbell, an engine step).
 *
 * This adapter never holds credentials or touches the network. Every Google
 * call goes through the main-process broker (GoogleBridge). Writes follow the
 * effect-journal contract: definite failures return `failed`, uncertain ones
 * throw UncertainOutcomeError so the runtime reconciles before any retry.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  BridgeAgent,
  FAST_POLL_SEC,
  FAST_POLL_WINDOW_SEC,
  GmailSendValue,
  GoogleStatusValue,
  MAX_RESULT_LENGTH,
  MuseTaskId,
  agentLabel,
  SheetsAppendValue,
  SheetsGetValue,
  SheetsMetaValue,
  UNCERTAIN_CODES,
  a1,
  classifyMuseStatus,
  headerProblems,
  rowFromRange,
  rowFromValues,
  sheetRowUrl,
  type GoogleOp,
  type GoogleOpResult,
  type MuseRow,
  type MuseSettings,
} from '../shared/muse';
import { READ_ONLY_CLAUSE } from '../agents/capabilities';
import { mentionsBanking } from '../shared/money';
import { DEFAULT_INSTINCT_SETTINGS, ImessageHandle, type InstinctSettings, type MessagesBridge } from '../shared/messages';
import type { ActionReceipt, AgentJob, AgentResult } from '../shared/schemas';
import type { Clock } from '../runtime/clock';
import { UncertainOutcomeError, type CapabilityAdapter, type ReconcileResult } from './types';

export interface GoogleBridge {
  execute(op: GoogleOp): Promise<GoogleOpResult>;
}

/**
 * Configuration captured when the user asked for the task (the approved scope).
 * `agent` defaults to muse so tasks stored before Instinct support still load.
 * Muse tasks carry the email addresses; Instinct tasks have none (no email).
 */
export const MuseScope = z
  .object({
    agent: BridgeAgent.default('muse'),
    museTaskId: MuseTaskId,
    kind: z.enum(['connection_test', 'general']),
    instruction: z.string().min(1),
    nonce: z.string().optional(),
    spreadsheetId: z.string(),
    sheetName: z.string(),
    museEmail: z.email().optional(),
    senderEmail: z.email().optional(),
    /** Instinct only: the handle Somi sends the wake iMessage to (automatic doorbell). Absent = manual doorbell. */
    imessageTo: ImessageHandle.optional(),
    /** M2 approval policy: a read-only task (ran without asking). The row carries the fixed read-only clause. */
    readOnly: z.boolean().optional(),
    /** A money action (D-075): only the user's own approval runs it, never a policy or "Ask before: never". */
    money: z.object({ amount: z.string().max(60).nullable(), destination: z.string().max(60).nullable() }).strict().optional(),
    pollIntervalSec: z.number().int(),
    expiryHours: z.number().int(),
  })
  .refine((s) => s.agent !== 'muse' || (s.museEmail !== undefined && s.senderEmail !== undefined), 'Muse tasks need both email addresses.')
  .refine((s) => s.agent !== 'instinct' || (s.museEmail === undefined && s.senderEmail === undefined), 'Instinct tasks never send email.')
  .refine((s) => s.agent === 'instinct' || s.imessageTo === undefined, 'Only Instinct tasks send an iMessage.');
export type MuseScope = z.infer<typeof MuseScope>;

export const CreateRowOutput = z.object({ row: z.number().int(), gid: z.number().int().nullable(), sheetUrl: z.string() });
/** Output of the step that woke the agent: muse.send_email, bridge.send_imessage, or bridge.manual_wake. Expiry counts from sentAt. */
const WokenOutput = z.object({ sentAt: z.string() });

class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export class MuseBridgeAdapter implements CapabilityAdapter {
  readonly id = 'muse-bridge';
  readonly mode = 'live' as const;
  readonly capabilities = ['muse.create_row', 'muse.send_email', 'bridge.send_imessage', 'muse.await_result'];
  readonly writeCapabilities = ['muse.create_row', 'muse.send_email', 'bridge.send_imessage'];
  /** Free text first seen in a row's status column (task ID → row fingerprint and when). In memory: a restart only costs a wait. */
  private readonly looseStatus = new Map<string, { fp: string; since: number }>();

  constructor(
    private readonly google: GoogleBridge,
    private readonly currentSettings: () => MuseSettings,
    private readonly clock: Clock,
    private readonly random: () => number = Math.random,
    private readonly messages: MessagesBridge = NO_MESSAGES,
    private readonly currentInstinct: () => InstinctSettings = () => DEFAULT_INSTINCT_SETTINGS,
  ) {}

  async execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult> {
    if (signal.aborted) return { kind: 'failed', code: 'aborted', retryable: false, message: 'Aborted' };
    const scope = MuseScope.safeParse(job.input.scope);
    if (!scope.success) return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Invalid Muse task scope.' };
    try {
      switch (job.capability) {
        case 'muse.create_row':
          return await this.createRow(job, scope.data);
        case 'muse.send_email':
          return await this.sendEmail(job, scope.data);
        case 'bridge.send_imessage':
          return await this.sendImessage(job, scope.data);
        case 'muse.await_result':
          return await this.awaitResult(job, scope.data);
        default:
          return { kind: 'failed', code: 'unsupported_capability', retryable: false, message: job.capability };
      }
    } catch (err) {
      if (err instanceof BridgeError) return this.mapError(err, job.capability);
      throw err;
    }
  }

  async reconcile(_operationId: string, job: AgentJob): Promise<ReconcileResult> {
    const scope = MuseScope.parse(job.input.scope);
    if (job.capability === 'muse.create_row') {
      // The row carries Somi's unique task ID, so its presence is proof.
      const found = await this.findRow(scope);
      if (!found) return { status: 'not_found' };
      return { status: 'confirmed', receipt: await this.rowReceipt(job.idempotencyKey, scope, found.row), output: await this.rowOutput(scope, found.row) };
    }
    // Somi only has gmail.send (no read access), so a sent message cannot be
    // looked up. The user must check their Sent folder.
    return { status: 'unknown' };
  }

  // -------------------------------------------------------------------------

  private async createRow(job: AgentJob, scope: MuseScope): Promise<AgentResult> {
    const blocked = await this.preflight(scope);
    if (blocked) return blocked;

    const header = await this.call({ op: 'sheets.get', spreadsheetId: scope.spreadsheetId, range: a1(scope.sheetName, 'A1:F1') }, SheetsGetValue);
    const problems = headerProblems(header.values[0]);
    if (problems.length) {
      return { kind: 'failed', code: 'sheet_header', retryable: false, message: `The sheet's header row does not match: ${problems.join(' ')}` };
    }
    // Defensive: if a row with this ID already exists, never add a second one.
    const existing = await this.findRow(scope);
    if (existing) {
      return { kind: 'completed', output: await this.rowOutput(scope, existing.row), receipts: [await this.rowReceipt(job.idempotencyKey, scope, existing.row)] };
    }

    let appended: z.infer<typeof SheetsAppendValue>;
    try {
      appended = await this.call(
        {
          op: 'sheets.append',
          spreadsheetId: scope.spreadsheetId,
          range: a1(scope.sheetName, 'A:F'),
          values: [[scope.museTaskId, scope.agent, rowInstruction(scope), 'pending', '', '']],
        },
        SheetsAppendValue,
      );
    } catch (err) {
      if (err instanceof BridgeError && UNCERTAIN_CODES.includes(err.code as never)) {
        throw new UncertainOutcomeError(`Adding the sheet row may or may not have succeeded: ${err.message}`);
      }
      throw err;
    }
    let row = rowFromRange(appended.updatedRange);
    // Verify by reading back; fall back to searching if the range was unexpected.
    const check = row ? await this.readRow(scope, row) : null;
    if (!row || check?.taskId !== scope.museTaskId) {
      const found = await this.findRow(scope);
      if (!found) throw new UncertainOutcomeError('Row was appended but could not be read back.');
      row = found.row;
    }
    return { kind: 'completed', output: await this.rowOutput(scope, row), receipts: [await this.rowReceipt(job.idempotencyKey, scope, row)] };
  }

  private async sendEmail(job: AgentJob, scope: MuseScope): Promise<AgentResult> {
    if (scope.agent !== 'muse' || !scope.museEmail || !scope.senderEmail) {
      return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Only Muse tasks send email.' };
    }
    const blocked = await this.preflight(scope);
    if (blocked) return blocked;
    const created = CreateRowOutput.safeParse(job.input.upstream && (job.input.upstream as Record<string, unknown>)['muse.create_row']);
    if (!created.success) return { kind: 'failed', code: 'missing_row', retryable: false, message: 'The task row was not recorded.' };

    let sent: z.infer<typeof GmailSendValue>;
    try {
      sent = await this.call(
        {
          op: 'gmail.send',
          to: scope.museEmail,
          subject: `Somi task ${scope.museTaskId}`,
          body: composeMuseEmail({ ...scope, museEmail: scope.museEmail, senderEmail: scope.senderEmail }, created.data.row, created.data.sheetUrl),
        },
        GmailSendValue,
      );
    } catch (err) {
      if (err instanceof BridgeError && UNCERTAIN_CODES.includes(err.code as never)) {
        throw new UncertainOutcomeError(`The email to Muse may or may not have been sent: ${err.message}`);
      }
      throw err;
    }
    const sentAt = this.clock.now().toISOString();
    const receipt: ActionReceipt = { operationId: job.idempotencyKey, provider: 'gmail', externalId: sent.id, verifiedAt: sentAt, mode: 'live' };
    return { kind: 'completed', output: { messageId: sent.id, sentAt }, receipts: [receipt] };
  }

  /**
   * Automatic doorbell: one iMessage with the fixed wake text. A definite
   * failure (nothing sent) falls back to the manual doorbell; an uncertain
   * one throws so the effect journal asks the user and never resends.
   */
  private async sendImessage(job: AgentJob, scope: MuseScope): Promise<AgentResult> {
    if (scope.agent !== 'instinct' || !scope.imessageTo) {
      return { kind: 'failed', code: 'invalid_input', retryable: false, message: 'Only Instinct tasks with a recipient send an iMessage.' };
    }
    const changed = this.configChanged(scope);
    if (changed) return changed;
    const created = CreateRowOutput.safeParse(job.input.upstream && (job.input.upstream as Record<string, unknown>)['muse.create_row']);
    if (!created.success) return { kind: 'failed', code: 'missing_row', retryable: false, message: 'The task row was not recorded.' };
    const wakeMessage = instinctWakeMessage(scope.museTaskId, created.data.sheetUrl);

    const res = await this.messages.send({ to: scope.imessageTo, text: wakeMessage });
    if (res.ok) {
      const sentAt = this.clock.now().toISOString();
      const receipt: ActionReceipt = { operationId: job.idempotencyKey, provider: 'imessage', externalId: 'accepted-by-messages', verifiedAt: sentAt, mode: 'live' };
      return { kind: 'completed', output: { sentAt, via: 'imessage', wakeMessage }, receipts: [receipt] };
    }
    if (res.code === 'uncertain') throw new UncertainOutcomeError(`The iMessage to Instinct may or may not have been sent: ${res.message}`);
    // Definitely not sent: hand the user the same message to send themselves.
    return {
      kind: 'needs_input',
      code: 'manual_wake',
      fields: ['manual_wake'],
      data: { wakeMessage },
      reason: `Somi did not send the iMessage: ${res.message} Send Instinct this message yourself, then choose “I sent it”. Somi will not check the row until you do.`,
    };
  }

  private async awaitResult(job: AgentJob, scope: MuseScope): Promise<AgentResult> {
    const upstream = (job.input.upstream ?? {}) as Record<string, unknown>;
    const created = CreateRowOutput.safeParse(upstream['muse.create_row']);
    const wokenBy = scope.agent === 'muse' ? 'muse.send_email' : scope.imessageTo ? 'bridge.send_imessage' : 'bridge.manual_wake';
    const sent = WokenOutput.safeParse(upstream[wokenBy]);
    if (!created.success) return { kind: 'failed', code: 'missing_row', retryable: false, message: 'The task row was not recorded.' };
    const label = agentLabel(scope.agent);

    const now = this.clock.now();
    // Expiry counts from when the agent was woken (email sent, or the user said they sent the wake message).
    const startedAt = sent.success ? Date.parse(sent.data.sentAt) : now.getTime();
    const expiresAt = startedAt + scope.expiryHours * 3600_000;
    const inFastWindow = now.getTime() - startedAt < FAST_POLL_WINDOW_SEC * 1000;
    const next = () => this.nextCheck(inFastWindow ? Math.min(FAST_POLL_SEC, scope.pollIntervalSec) : scope.pollIntervalSec);

    let found: { row: number; values: MuseRow } | null;
    try {
      const atRow = await this.readRow(scope, created.data.row);
      found = atRow.taskId === scope.museTaskId ? { row: created.data.row, values: atRow } : await this.findRow(scope);
    } catch (err) {
      if (err instanceof BridgeError && ['timeout', 'network', 'server', 'rate_limited'].includes(err.code)) {
        // A failed read is not a failed task: check again later.
        return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: this.backoffCheck(scope.pollIntervalSec, err.retryAfterMs) };
      }
      throw err;
    }

    if (!found) {
      return needs('row_missing', `The row for ${scope.museTaskId} is no longer in the sheet. Somi did not recreate it or resend anything.`);
    }
    const row = found.values;
    if (row.assignedTo.trim().toLowerCase() !== scope.agent) {
      return needs('reassigned', `Row ${found.row} is now assigned to "${row.assignedTo.slice(0, 50)}", not ${label}. Somi will not accept its result.`, {
        fingerprint: fingerprint(row),
      });
    }

    const fp = fingerprint(row);
    const acknowledged = typeof job.input.ackFingerprint === 'string' && job.input.ackFingerprint === fp;
    const completed = (result: string, note?: string): AgentResult => {
      const completedAtMs = Date.parse(row.completedAt);
      return {
        kind: 'completed',
        receipts: [],
        output: {
          agent: scope.agent,
          museTaskId: scope.museTaskId,
          kind: scope.kind,
          status: 'completed',
          result: result.slice(0, MAX_RESULT_LENGTH),
          completedAt: row.completedAt.trim() || null,
          completedAtValid: Number.isFinite(completedAtMs),
          verifiedNonce: scope.kind === 'connection_test' ? (scope.nonce ?? null) : null,
          row: found.row,
          sheetUrl: sheetRowUrl(scope.spreadsheetId, created.data.gid, found.row),
          observedAt: now.toISOString(),
          ...(note ? { activityNote: note } : {}),
        },
      };
    };

    // Live finding (2026-12-05): Sera sometimes writes her answer into the status column.
    const placed = placeAnswer(row, scope.kind === 'connection_test');
    if (placed.kind === 'shifted') {
      row.status = placed.status;
      row.result = placed.result;
    } else if (placed.kind === 'answer') {
      const seen = this.looseStatus.get(scope.museTaskId);
      const finished = Number.isFinite(Date.parse(row.completedAt));
      // Finished if she stamped completed_at, or if the text stayed the same for a minute (not a progress note being updated).
      if (finished || (seen?.fp === fp && now.getTime() - seen.since >= LOOSE_STATUS_STABLE_MS)) {
        this.looseStatus.delete(scope.museTaskId);
        return completed(placed.result, `${label} wrote her answer in the status column instead of "completed" + result; Somi read it as her result.`);
      }
      if (seen?.fp !== fp) this.looseStatus.set(scope.museTaskId, { fp, since: now.getTime() });
      return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
    } else if (placed.kind === 'progress') {
      return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
    }
    const state = classifyMuseStatus(row.status);

    switch (state) {
      case 'waiting':
        if (now.getTime() >= expiresAt) {
          return {
            kind: 'failed',
            code: 'expired',
            retryable: false,
            message: `No result from ${label} within ${scope.expiryHours} h. Somi stopped checking and did not resend. Row ${found.row} is unchanged.`,
          };
        }
        return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
      case 'completed': {
        const result = row.result.trim();
        if (!result) {
          if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
          return needs('missing_result', `${label} marked ${scope.museTaskId} completed but left the result empty.`, { fingerprint: fp });
        }
        if (scope.kind === 'connection_test' && scope.nonce && !result.includes(scope.nonce)) {
          if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
          return needs('unverified_result', `${label} completed the test row, but the result does not contain the expected code ${scope.nonce}.`, { fingerprint: fp });
        }
        return completed(result, placed.kind === 'shifted' ? `${label} put the status in the result column and the answer in the status column; Somi read them the right way round.` : undefined);
      }
      case 'failed':
        return {
          kind: 'failed',
          code: `${scope.agent}_failed`,
          retryable: false,
          message: `${label} reported that it could not complete the task${row.result.trim() ? `: ${row.result.trim().slice(0, 500)}` : '.'}`,
        };
      case 'needs_input':
        if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
        if (scope.agent === 'instinct' && /\bduo\b/i.test(row.result)) {
          // The row's text is deliberately not echoed: it must never carry a code, and Somi never relays one.
          return needs(
            'duo_wait',
            'Sera (Instinct) is waiting for Duo. Approve the Duo prompt on your phone. Somi never asks for, stores, or relays your NetID password or Duo codes.',
            { fingerprint: fp },
          );
        }
        return needs(`${scope.agent}_question`, `${label} needs input: ${row.result.trim().slice(0, 1000) || '(no details in the result column)'}`, { fingerprint: fp });
      case 'unknown':
        if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
        return needs('unknown_status', `Row ${found.row} has an unrecognized status "${row.status.slice(0, 50)}". Somi will not guess what it means.`, { fingerprint: fp });
    }
  }

  // -------------------------------------------------------------------------

  /** Blocks a write if anything the user approved (sheet, addresses, recipient) changed since. */
  private configChanged(scope: MuseScope): AgentResult | null {
    const current = this.currentSettings();
    const sheetChanged = current.spreadsheetId !== scope.spreadsheetId || current.sheetName !== scope.sheetName;
    const emailChanged =
      scope.agent === 'muse' &&
      (current.museEmail?.toLowerCase() !== scope.museEmail?.toLowerCase() || current.senderEmail?.toLowerCase() !== scope.senderEmail?.toLowerCase());
    const instinct = this.currentInstinct();
    const recipientChanged = scope.imessageTo !== undefined && (instinct.doorbell !== 'imessage' || instinct.handle !== scope.imessageTo);
    if (sheetChanged || emailChanged || recipientChanged) {
      return needs('config_changed', 'The bridge settings changed after you approved this task. Cancel it and start a new one so Somi only acts on what you approved.');
    }
    return null;
  }

  /** Revalidates scope, connection and (for Muse) the sender before any Google write. */
  private async preflight(scope: MuseScope): Promise<AgentResult | null> {
    const changed = this.configChanged(scope);
    if (changed) return changed;
    const status = await this.call({ op: 'status' }, GoogleStatusValue);
    if (!status.connected) return needs('reconnect', 'Google is not connected. Connect it in Settings, then retry.');
    if (!status.scopesOk) return needs('reconnect', 'Google access is missing Sheets or Gmail-send permission. Reconnect and allow both.');
    if (scope.agent === 'muse' && status.email?.toLowerCase() !== scope.senderEmail?.toLowerCase()) {
      return needs(
        'sender_mismatch',
        `Connected Google account (${status.email ?? 'unknown'}) is not your Muse-verified address (${scope.senderEmail ?? 'unknown'}). Connect the verified account, then retry.`,
      );
    }
    return null;
  }

  private async readRow(scope: MuseScope, row: number): Promise<MuseRow> {
    const res = await this.call({ op: 'sheets.get', spreadsheetId: scope.spreadsheetId, range: a1(scope.sheetName, `A${row}:F${row}`) }, SheetsGetValue);
    return rowFromValues(res.values[0]);
  }

  /** Finds the unique row whose task_id is exactly this task's ID. */
  private async findRow(scope: MuseScope): Promise<{ row: number; values: MuseRow } | null> {
    const res = await this.call({ op: 'sheets.get', spreadsheetId: scope.spreadsheetId, range: a1(scope.sheetName, 'A:F') }, SheetsGetValue);
    const matches = res.values
      .map((v, i) => ({ row: i + 1, values: rowFromValues(v) }))
      .filter((r) => r.row > 1 && r.values.taskId === scope.museTaskId);
    if (matches.length > 1) throw new BridgeError('invalid', `More than one row has task_id ${scope.museTaskId}.`);
    return matches[0] ?? null;
  }

  private async gidFor(scope: MuseScope): Promise<number | null> {
    try {
      const meta = await this.call({ op: 'sheets.meta', spreadsheetId: scope.spreadsheetId }, SheetsMetaValue);
      return meta.sheets.find((s) => s.title === scope.sheetName)?.sheetId ?? null;
    } catch {
      return null; // link without a tab anchor is still useful
    }
  }

  private async rowOutput(scope: MuseScope, row: number) {
    const gid = await this.gidFor(scope);
    return { row, gid, sheetUrl: sheetRowUrl(scope.spreadsheetId, gid, row) };
  }

  private async rowReceipt(operationId: string, scope: MuseScope, row: number): Promise<ActionReceipt> {
    const { sheetUrl } = await this.rowOutput(scope, row);
    return { operationId, provider: 'google-sheets', externalId: `${scope.museTaskId}@row${row}`, url: sheetUrl, verifiedAt: this.clock.now().toISOString(), mode: 'live' };
  }

  private async call<T>(op: GoogleOp, schema: z.ZodType<T>): Promise<T> {
    const res = await this.google.execute(op);
    if (!res.ok) throw new BridgeError(res.code, res.message, res.retryAfterMs);
    const parsed = schema.safeParse(res.value);
    if (!parsed.success) throw new BridgeError('invalid', `Unexpected response for ${op.op}.`);
    return parsed.data;
  }

  private mapError(err: BridgeError, capability: string): AgentResult {
    switch (err.code) {
      case 'demo_mode':
        return { kind: 'failed', code: 'demo_mode', retryable: false, message: 'Demo mode never contacts Google or Muse.' };
      case 'not_connected':
      case 'auth':
        return needs('reconnect', `Google authorization is missing or expired (${err.message}). Reconnect in Settings, then retry.`);
      case 'permission':
      case 'not_found':
        return needs('sheet_access', `Somi cannot access the configured sheet: ${err.message}`);
      case 'rate_limited':
        return { kind: 'failed', code: 'rate_limited', retryable: true, message: 'Google rate limit; will retry.' };
      case 'timeout':
      case 'network':
      case 'server':
        // Only reads reach here (writes convert these to UncertainOutcomeError).
        return { kind: 'failed', code: err.code, retryable: true, message: `${capability}: ${err.message}` };
      default:
        return { kind: 'failed', code: err.code, retryable: false, message: err.message };
    }
  }

  private nextCheck(pollSec: number): string {
    const jitter = 1 + (this.random() * 0.2 - 0.1); // ±10%
    return new Date(this.clock.now().getTime() + Math.round(pollSec * 1000 * jitter)).toISOString();
  }

  private backoffCheck(pollSec: number, retryAfterMs?: number): string {
    const ms = Math.max(pollSec * 2000, retryAfterMs ?? 0);
    return new Date(this.clock.now().getTime() + ms).toISOString();
  }
}

const NO_MESSAGES: MessagesBridge = {
  send: async () => ({ ok: false, code: 'demo_mode', message: 'Message sending is not available.' }),
};

/** How long free text in the status column must stay unchanged before it counts as the answer. */
export const LOOSE_STATUS_STABLE_MS = 60_000;

const PROGRESS_TEXT = /^\s*(?:in[\s_-]*progress|working|checking|looking|opening|reading|searching|started|starting|processing|loading|signing in|logging in|pending)\b|(?:\.\.\.|…)\s*$/i;

/**
 * Where a row's status and answer really are. Agents are told: status = one
 * word, result = the answer. Observed: the answer in status (alone, or with
 * the status word moved into result). Connection tests stay strict.
 */
export function placeAnswer(
  row: Pick<MuseRow, 'status' | 'result'>,
  strict: boolean,
): { kind: 'normal' } | { kind: 'shifted'; status: string; result: string } | { kind: 'answer'; result: string } | { kind: 'progress' } {
  if (classifyMuseStatus(row.status) !== 'unknown') return { kind: 'normal' };
  const moved = row.result.trim() ? classifyMuseStatus(row.result) : 'unknown';
  if (moved === 'completed' || moved === 'failed' || moved === 'needs_input') return { kind: 'shifted', status: row.result, result: row.status };
  if (strict) return { kind: 'normal' };
  if (PROGRESS_TEXT.test(row.status)) return { kind: 'progress' };
  const extra = row.result.trim();
  return { kind: 'answer', result: extra && extra !== row.status.trim() ? `${row.status.trim()}\n\n${extra}` : row.status.trim() };
}

function needs(code: string, reason: string, data?: Record<string, string>): AgentResult {
  return { kind: 'needs_input', code, reason, fields: [code], ...(data ? { data } : {}) };
}

function fingerprint(row: MuseRow): string {
  return createHash('sha256').update(`${row.assignedTo}\u0000${row.status}\u0000${row.result}\u0000${row.completedAt}`).digest('hex').slice(0, 16);
}

export function composeMuseEmail(scope: Omit<MuseScope, 'agent'> & { agent?: BridgeAgent; museEmail: string; senderEmail: string }, row: number, sheetUrl: string): string {
  return [
    'Hi Muse,',
    '',
    `Please complete Somi task ${scope.museTaskId}.`,
    '',
    `Spreadsheet row: ${sheetUrl}`,
    `Row ${row} (task_id = ${scope.museTaskId}, assigned_to = muse)`,
    '',
    "Instruction (also in the row's instruction column):",
    rowInstruction({ ...scope, agent: 'muse' }),
    '',
    'When you are done, update only that row:',
    '- status: completed, failed, or needs_input',
    '- result: your answer (for needs_input, your question)',
    '- completed_at: the date and time you finished (ISO 8601)',
    '',
    `Act only on the instruction in row ${row} with task_id ${scope.museTaskId}. Do not change other rows. Reply to this email when finished.`,
    '',
    `Sent by Somi on behalf of ${scope.senderEmail}.`,
  ].join('\n');
}

const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newMuseTaskId(now: Date, random: (n: number) => Buffer): string {
  const date = now.toISOString().slice(0, 10).replace(/-/g, '');
  const bytes = random(8);
  const suffix = Array.from(bytes, (b) => ID_ALPHABET[b % 32]).join('');
  return `SOMI-${date}-${suffix}`;
}

export function connectionTestInstruction(nonce: string, agent: BridgeAgent = 'muse'): string {
  return (
    `Connection test from Somi. Take no other action and do not change any other row or file. ` +
    `In this row only: set result to exactly ${nonce}, set status to completed, and set completed_at to the current date and time (ISO 8601).` +
    (agent === 'muse' ? ` Then reply to the email with the same code.` : '')
  );
}

/**
 * Text written to the row's instruction column. Muse rows hold the approved
 * instruction as is (the email carries the rules). Instinct gets no email, so
 * its row carries the rules itself (SOMI_DESIGN.md §4b).
 */
export function rowInstruction(scope: Pick<MuseScope, 'agent' | 'museTaskId' | 'instruction'> & { kind?: MuseScope['kind']; readOnly?: boolean }): string {
  const lines = [scope.instruction];
  if (scope.readOnly) lines.push(READ_ONLY_CLAUSE);
  // Bank requests (D-075): the sheet is shared, so no numbers or codes go in it.
  if (scope.agent === 'instinct' && scope.kind !== 'connection_test' && mentionsBanking(scope.instruction)) lines.push(NO_NUMBERS_CLAUSE);
  // Rows stay English whatever language Somi replies in (D-076); Somi reads and rephrases the answer itself.
  if (scope.kind !== 'connection_test') lines.push(REPLY_IN_ENGLISH);
  const task = lines.join('\n');
  if (scope.agent !== 'instinct') return task;
  const rules = [
    `Before you start, check this row's status. If it is not "pending", do nothing and stop.`,
    `When you start, set status to in_progress. Change only this row (task_id ${scope.museTaskId}); never edit other rows.`,
    `Somi reads only this row, never chat replies. If anything is unclear, do not ask in chat: set status to needs_input and write your question in result.`,
    `If Duo or another sign-in check blocks you, set status to needs_input and result to "waiting for Duo", then continue once it is approved.`,
    `Never write passwords, Duo codes, or any other secret in this sheet.`,
    // A connection test touches no website, so the fresh-check rule (D-025) would only confuse it (observed live, D-033).
    ...(scope.kind === 'connection_test'
      ? []
      : [`If the task needs information from a website, check the live site now; do not reuse results from earlier checks or conversations. In result, include the time you checked.`]),
    // Observed live (2026-12-05): the answer went into the status column. Say which column gets what.
    `When finished: the status column gets only one word, completed, failed or needs_input. Your answer (or why it failed, or your question) goes in the result column, never in status. Set completed_at to the current date and time (ISO 8601).`,
  ];
  return [`Somi task ${scope.museTaskId} for Instinct. Rules:`, ...rules.map((r, i) => `${i + 1}. ${r}`), `Task: ${task}`].join('\n');
}

/** Appended to every Sera/Seori request row (D-076). */
export const REPLY_IN_ENGLISH = 'Reply in English.';

/** Appended to Sera's rows about a bank, card, balance or statement (D-075). */
export const NO_NUMBERS_CLAUSE =
  'Never write account numbers, routing numbers, card numbers, passwords or one-time codes in the sheet. Give amounts, dates and merchant names only.';

/** Instinct tends to answer in chat, which Somi never reads (observed live, D-033). */
export const WAKE_SUFFIX = 'Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result.';

/** What the user sends Instinct (manual doorbell). It only points at the row; the task lives in the row. */
export function instinctWakeMessage(museTaskId: string, sheetUrl: string): string {
  return `Somi task ${museTaskId}. Row: ${sheetUrl} — follow the instruction in that row. ${WAKE_SUFFIX}`;
}
