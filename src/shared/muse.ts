/**
 * Muse email/Sheets bridge contracts (SOMI_DESIGN.md §4a). Somi writes a
 * uniquely identified row to the user's task-queue sheet, emails Muse from the
 * user's Muse-verified Google account, and watches that row for the result.
 * Everything Muse writes back is untrusted data.
 */
import { z } from 'zod';

export const MUSE_SHEET_COLUMNS = ['task_id', 'assigned_to', 'instruction', 'status', 'result', 'completed_at'] as const;

/** Agents served by the sheet bridge. The value is also the row's assigned_to. */
export const BridgeAgent = z.enum(['muse', 'instinct']);
export type BridgeAgent = z.infer<typeof BridgeAgent>;
export function agentLabel(agent: BridgeAgent): string {
  return agent === 'instinct' ? 'Instinct' : 'Muse';
}

/** SOMI-YYYYMMDD-XXXXXXXX (Crockford-ish alphabet, no ambiguous chars). */
export const MuseTaskId = z.string().regex(/^SOMI-\d{8}-[0-9A-HJKMNP-TV-Z]{8}$/);

export const SpreadsheetId = z.string().regex(/^[A-Za-z0-9_-]{20,100}$/, 'not a Google spreadsheet ID');

export const MuseSettings = z.object({
  spreadsheetId: SpreadsheetId.nullable(),
  sheetName: z.string().trim().min(1).max(100).nullable(),
  museEmail: z.email().nullable(),
  /** The address Muse has verified; the connected Google account must match it. */
  senderEmail: z.email().nullable(),
  pollIntervalSec: z.number().int().min(30).max(3600),
  expiryHours: z.number().int().min(1).max(168),
});
export type MuseSettings = z.infer<typeof MuseSettings>;

/** Agents usually answer within a few minutes, so check often at first, then fall back to pollIntervalSec. */
export const FAST_POLL_SEC = 10;
export const FAST_POLL_WINDOW_SEC = 180;

export const DEFAULT_MUSE_SETTINGS: MuseSettings = {
  spreadsheetId: null,
  sheetName: null,
  museEmail: null,
  senderEmail: null,
  pollIntervalSec: 60,
  expiryHours: 24,
};

export function museSettingsComplete(s: MuseSettings): s is MuseSettings & {
  spreadsheetId: string; sheetName: string; museEmail: string; senderEmail: string;
} {
  return Boolean(s.spreadsheetId && s.sheetName && s.museEmail && s.senderEmail);
}

/** Instinct needs only the shared sheet (no email addresses). */
export function sheetSettingsComplete(s: MuseSettings): s is MuseSettings & { spreadsheetId: string; sheetName: string } {
  return Boolean(s.spreadsheetId && s.sheetName);
}

/** Accepts a full Google Sheets URL or a bare ID. */
export function parseSpreadsheetId(input: string): string | null {
  const t = input.trim();
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(t);
  const id = m?.[1] ?? t;
  return SpreadsheetId.safeParse(id).success ? id : null;
}

/** A1 range with a safely quoted sheet name, e.g. 'Somi Task Queue'!A7:F7. */
export function a1(sheetName: string, range: string): string {
  return `'${sheetName.replace(/'/g, "''")}'!${range}`;
}

/** Row number from an A1 range such as 'Sheet1'!A7:F7. */
export function rowFromRange(range: string): number | null {
  const m = /!\$?[A-Z]+\$?(\d+)(?::\$?[A-Z]+\$?(\d+))?$/.exec(range);
  if (!m) return null;
  if (m[2] && m[2] !== m[1]) return null; // must be exactly one row
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 2 ? n : null;
}

export function sheetRowUrl(spreadsheetId: string, gid: number | null, row: number | null): string {
  const base = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  if (gid === null) return base;
  return `${base}#gid=${gid}${row ? `&range=A${row}:F${row}` : ''}`;
}

// ---------------------------------------------------------------------------
// Row status vocabulary (what Somi asks Muse to write)
// ---------------------------------------------------------------------------

export type MuseRowState = 'waiting' | 'completed' | 'failed' | 'needs_input' | 'unknown';

export function classifyMuseStatus(raw: string): MuseRowState {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['', 'pending', 'in_progress', 'working', 'received', 'started', 'queued'].includes(s)) return 'waiting';
  if (['completed', 'complete', 'done', 'success', 'succeeded'].includes(s)) return 'completed';
  if (['failed', 'failure', 'error'].includes(s)) return 'failed';
  if (['needs_input', 'needs_user_input', 'blocked', 'question', 'waiting_for_user'].includes(s)) return 'needs_input';
  return 'unknown';
}

export const MuseRow = z.object({
  taskId: z.string(),
  assignedTo: z.string(),
  instruction: z.string(),
  status: z.string(),
  result: z.string(),
  completedAt: z.string(),
});
export type MuseRow = z.infer<typeof MuseRow>;

export function rowFromValues(values: readonly unknown[] | undefined): MuseRow {
  const cell = (i: number) => (values && values[i] != null ? String(values[i]) : '');
  return { taskId: cell(0).trim(), assignedTo: cell(1), instruction: cell(2), status: cell(3), result: cell(4), completedAt: cell(5) };
}

export const MAX_INSTRUCTION_LENGTH = 2000;
export const MAX_RESULT_LENGTH = 10_000;

// ---------------------------------------------------------------------------
// Google operations the runtime may ask main to perform (credential broker)
// ---------------------------------------------------------------------------

const range = z.string().min(3).max(200);
const noNewlines = z.string().refine((s) => !/[\r\n]/.test(s), 'must not contain line breaks');

export const GoogleOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('status') }).strict(),
  z.object({ op: z.literal('sheets.meta'), spreadsheetId: SpreadsheetId }).strict(),
  z.object({ op: z.literal('sheets.get'), spreadsheetId: SpreadsheetId, range }).strict(),
  z
    .object({
      op: z.literal('sheets.append'),
      spreadsheetId: SpreadsheetId,
      range,
      values: z.array(z.array(z.string().max(MAX_RESULT_LENGTH)).max(26)).length(1),
    })
    .strict(),
  z
    .object({
      op: z.literal('gmail.send'),
      to: z.email(),
      subject: noNewlines.pipe(z.string().min(1).max(200)),
      body: z.string().min(1).max(20_000),
    })
    .strict(),
]);
export type GoogleOp = z.infer<typeof GoogleOp>;

export const GoogleErrorCode = z.enum([
  'demo_mode',
  'not_connected',
  'auth',
  'permission',
  'not_found',
  'rate_limited',
  'invalid',
  'timeout',
  'network',
  'server',
]);
export type GoogleErrorCode = z.infer<typeof GoogleErrorCode>;

/** For a write, these codes mean the outcome is unknown and must be reconciled. */
export const UNCERTAIN_CODES: readonly GoogleErrorCode[] = ['timeout', 'network', 'server'];

export const GoogleOpResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({ ok: z.literal(false), code: GoogleErrorCode, message: z.string(), retryAfterMs: z.number().optional() }),
]);
export type GoogleOpResult = z.infer<typeof GoogleOpResult>;

export const GoogleStatusValue = z.object({ connected: z.boolean(), email: z.string().nullable(), scopesOk: z.boolean() });
export const SheetsMetaValue = z.object({
  title: z.string(),
  sheets: z.array(z.object({ sheetId: z.number().int(), title: z.string() })),
});
export const SheetsGetValue = z.object({ values: z.array(z.array(z.unknown())) });
export const SheetsAppendValue = z.object({ updatedRange: z.string() });
export const GmailSendValue = z.object({ id: z.string().min(1), threadId: z.string().optional() });

export const GoogleShellStatus = z.object({
  clientConfigured: z.boolean(),
  connected: z.boolean(),
  email: z.string().nullable(),
  connecting: z.boolean(),
  error: z.string().nullable(),
  secureStorageAvailable: z.boolean(),
});
export type GoogleShellStatus = z.infer<typeof GoogleShellStatus>;

export const SheetCheckResult = z.object({
  title: z.string(),
  sheetName: z.string().nullable(),
  headerOk: z.boolean(),
  problems: z.array(z.string()),
  tabs: z.array(z.string()),
});
export type SheetCheckResult = z.infer<typeof SheetCheckResult>;

/** Header check shared by main (Settings "Check sheet") and the adapter. */
export function headerProblems(headerRow: readonly unknown[] | undefined): string[] {
  const got = (headerRow ?? []).map((c) => String(c ?? '').trim().toLowerCase());
  const problems: string[] = [];
  MUSE_SHEET_COLUMNS.forEach((col, i) => {
    if (got[i] !== col) problems.push(`Column ${String.fromCharCode(65 + i)} should be "${col}" (found "${got[i] ?? ''}").`);
  });
  return problems;
}
