/**
 * Muse email/Sheets bridge (live adapter). Muse has no verified inbound API;
 * the verified interface is: the user's Muse-verified email address sends
 * Muse an email that points at a row in a Google Sheet, Muse performs the
 * row's instruction, updates the row, and replies by email.
 *
 * This adapter never holds credentials or touches the network. Every Google
 * call goes through the main-process broker (GoogleBridge). Writes follow the
 * effect-journal contract: definite failures return `failed`, uncertain ones
 * throw UncertainOutcomeError so the runtime reconciles before any retry.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  GmailSendValue,
  GoogleStatusValue,
  MAX_RESULT_LENGTH,
  MUSE_ASSIGNEE,
  MuseTaskId,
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
import type { ActionReceipt, AgentJob, AgentResult } from '../shared/schemas';
import type { Clock } from '../runtime/clock';
import { UncertainOutcomeError, type CapabilityAdapter, type ReconcileResult } from './types';

export interface GoogleBridge {
  execute(op: GoogleOp): Promise<GoogleOpResult>;
}

/** Configuration captured when the user asked for the task (the approved scope). */
export const MuseScope = z.object({
  museTaskId: MuseTaskId,
  kind: z.enum(['connection_test', 'general']),
  instruction: z.string().min(1),
  nonce: z.string().optional(),
  spreadsheetId: z.string(),
  sheetName: z.string(),
  museEmail: z.email(),
  senderEmail: z.email(),
  pollIntervalSec: z.number().int(),
  expiryHours: z.number().int(),
});
export type MuseScope = z.infer<typeof MuseScope>;

const CreateRowOutput = z.object({ row: z.number().int(), gid: z.number().int().nullable(), sheetUrl: z.string() });
const SendOutput = z.object({ messageId: z.string(), sentAt: z.string() });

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
  readonly capabilities = ['muse.create_row', 'muse.send_email', 'muse.await_result'];
  readonly writeCapabilities = ['muse.create_row', 'muse.send_email'];

  constructor(
    private readonly google: GoogleBridge,
    private readonly currentSettings: () => MuseSettings,
    private readonly clock: Clock,
    private readonly random: () => number = Math.random,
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
          values: [[scope.museTaskId, MUSE_ASSIGNEE, scope.instruction, 'pending', '', '']],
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
    const blocked = await this.preflight(scope);
    if (blocked) return blocked;
    const created = CreateRowOutput.safeParse(job.input.upstream && (job.input.upstream as Record<string, unknown>)['muse.create_row']);
    if (!created.success) return { kind: 'failed', code: 'missing_row', retryable: false, message: 'The task row was not recorded.' };

    let sent: z.infer<typeof GmailSendValue>;
    try {
      sent = await this.call(
        { op: 'gmail.send', to: scope.museEmail, subject: `Somi task ${scope.museTaskId}`, body: composeMuseEmail(scope, created.data.row, created.data.sheetUrl) },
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

  private async awaitResult(job: AgentJob, scope: MuseScope): Promise<AgentResult> {
    const upstream = (job.input.upstream ?? {}) as Record<string, unknown>;
    const created = CreateRowOutput.safeParse(upstream['muse.create_row']);
    const sent = SendOutput.safeParse(upstream['muse.send_email']);
    if (!created.success) return { kind: 'failed', code: 'missing_row', retryable: false, message: 'The task row was not recorded.' };

    const now = this.clock.now();
    // A user-confirmed send has no timestamp of its own; fall back to now-based expiry from the row creation.
    const startedAt = sent.success ? Date.parse(sent.data.sentAt) : now.getTime();
    const expiresAt = startedAt + scope.expiryHours * 3600_000;
    const next = () => this.nextCheck(scope.pollIntervalSec);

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
    if (row.assignedTo.trim().toLowerCase() !== MUSE_ASSIGNEE) {
      return needs('reassigned', `Row ${found.row} is now assigned to "${row.assignedTo}", not Muse.`, { fingerprint: fingerprint(row) });
    }

    const state = classifyMuseStatus(row.status);
    const fp = fingerprint(row);
    const acknowledged = typeof job.input.ackFingerprint === 'string' && job.input.ackFingerprint === fp;

    switch (state) {
      case 'waiting':
        if (now.getTime() >= expiresAt) {
          return {
            kind: 'failed',
            code: 'expired',
            retryable: false,
            message: `No result from Muse within ${scope.expiryHours} h. Somi stopped checking and did not resend. Row ${found.row} is unchanged.`,
          };
        }
        return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
      case 'completed': {
        const result = row.result.trim();
        if (!result) {
          if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
          return needs('missing_result', `Muse marked ${scope.museTaskId} completed but left the result empty.`, { fingerprint: fp });
        }
        if (scope.kind === 'connection_test' && scope.nonce && !result.includes(scope.nonce)) {
          if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
          return needs('unverified_result', `Muse completed the test row, but the result does not contain the expected code ${scope.nonce}.`, { fingerprint: fp });
        }
        const completedAtMs = Date.parse(row.completedAt);
        return {
          kind: 'completed',
          receipts: [],
          output: {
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
          },
        };
      }
      case 'failed':
        return {
          kind: 'failed',
          code: 'muse_failed',
          retryable: false,
          message: `Muse reported that it could not complete the task${row.result.trim() ? `: ${row.result.trim().slice(0, 500)}` : '.'}`,
        };
      case 'needs_input':
        if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
        return needs('muse_question', `Muse needs input: ${row.result.trim().slice(0, 1000) || '(no details in the result column)'}`, { fingerprint: fp });
      case 'unknown':
        if (acknowledged) return { kind: 'waiting', watchId: scope.museTaskId, nextCheckAt: next() };
        return needs('unknown_status', `Row ${found.row} has an unrecognized status "${row.status.slice(0, 50)}". Somi will not guess what it means.`, { fingerprint: fp });
    }
  }

  // -------------------------------------------------------------------------

  /** Revalidates scope, connection and sender before any write. */
  private async preflight(scope: MuseScope): Promise<AgentResult | null> {
    const current = this.currentSettings();
    const changed =
      current.spreadsheetId !== scope.spreadsheetId ||
      current.sheetName !== scope.sheetName ||
      current.museEmail?.toLowerCase() !== scope.museEmail.toLowerCase() ||
      current.senderEmail?.toLowerCase() !== scope.senderEmail.toLowerCase();
    if (changed) {
      return needs('config_changed', 'The Muse settings changed after you approved this task. Cancel it and start a new one so Somi only acts on what you approved.');
    }
    const status = await this.call({ op: 'status' }, GoogleStatusValue);
    if (!status.connected) return needs('reconnect', 'Google is not connected. Connect it in Settings, then retry.');
    if (!status.scopesOk) return needs('reconnect', 'Google access is missing Sheets or Gmail-send permission. Reconnect and allow both.');
    if (status.email?.toLowerCase() !== scope.senderEmail.toLowerCase()) {
      return needs(
        'sender_mismatch',
        `Connected Google account (${status.email ?? 'unknown'}) is not your Muse-verified address (${scope.senderEmail}). Connect the verified account, then retry.`,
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

function needs(code: string, reason: string, data?: Record<string, string>): AgentResult {
  return { kind: 'needs_input', code, reason, fields: [code], ...(data ? { data } : {}) };
}

function fingerprint(row: MuseRow): string {
  return createHash('sha256').update(`${row.assignedTo}\u0000${row.status}\u0000${row.result}\u0000${row.completedAt}`).digest('hex').slice(0, 16);
}

export function composeMuseEmail(scope: MuseScope, row: number, sheetUrl: string): string {
  return [
    'Hi Muse,',
    '',
    `Please complete Somi task ${scope.museTaskId}.`,
    '',
    `Spreadsheet row: ${sheetUrl}`,
    `Row ${row} (task_id = ${scope.museTaskId}, assigned_to = ${MUSE_ASSIGNEE})`,
    '',
    "Instruction (also in the row's instruction column):",
    scope.instruction,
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

export function connectionTestInstruction(nonce: string): string {
  return (
    `Connection test from Somi. Take no other action and do not change any other row or file. ` +
    `In this row only: set result to exactly ${nonce}, set status to completed, and set completed_at to the current date and time (ISO 8601). ` +
    `Then reply to the email with the same code.`
  );
}
