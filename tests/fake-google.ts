import { MUSE_SHEET_COLUMNS, type GoogleErrorCode, type GoogleOp, type GoogleOpResult } from '../src/shared/muse';
import type { GoogleBridge } from '../src/adapters/muse-bridge';

export const SHEET_ID = 'FAKEsheetID_0123456789abcdef';
export const TAB = 'Queue';

type Injected = { code: GoogleErrorCode; applied?: boolean; retryAfterMs?: number };

/**
 * In-memory stand-in for main's Google broker: one spreadsheet with one tab,
 * a Gmail outbox, failure injection, and helpers that play Muse's part.
 * Makes no network requests.
 */
export class FakeGoogle implements GoogleBridge {
  connected = true;
  email = 'me@example.com';
  scopesOk = true;
  header: string[] = [...MUSE_SHEET_COLUMNS];
  rows: string[][] = []; // data rows; sheet row number = index + 2
  outbox: { to: string; subject: string; body: string }[] = [];
  /** Other tabs of the same spreadsheet (header row first), e.g. "Heads-ups". */
  tabs = new Map<string, string[][]>();
  calls: GoogleOp[] = [];
  private failures = new Map<string, Injected[]>();

  failNext(op: GoogleOp['op'], failure: Injected): void {
    const list = this.failures.get(op) ?? [];
    list.push(failure);
    this.failures.set(op, list);
  }

  writes(): GoogleOp[] {
    return this.calls.filter((c) => c.op === 'sheets.append' || c.op === 'gmail.send');
  }

  async execute(op: GoogleOp): Promise<GoogleOpResult> {
    this.calls.push(op);
    const injected = this.failures.get(op.op)?.shift();
    if (injected && !injected.applied) return { ok: false, code: injected.code, message: `injected ${injected.code}`, ...(injected.retryAfterMs ? { retryAfterMs: injected.retryAfterMs } : {}) };
    const result = this.apply(op);
    if (injected) return { ok: false, code: injected.code, message: `injected ${injected.code} (applied)` };
    return result;
  }

  private apply(op: GoogleOp): GoogleOpResult {
    if (op.op === 'status') return { ok: true, value: { connected: this.connected, email: this.connected ? this.email : null, scopesOk: this.scopesOk } };
    if (!this.connected) return { ok: false, code: 'not_connected', message: 'not connected' };
    if ('spreadsheetId' in op && op.spreadsheetId !== SHEET_ID) return { ok: false, code: 'not_found', message: 'no such spreadsheet' };
    switch (op.op) {
      case 'sheets.meta':
        return { ok: true, value: { title: 'Somi Task Queue', sheets: [{ sheetId: 42, title: TAB }, ...[...this.tabs.keys()].map((title, i) => ({ sheetId: 100 + i, title }))] } };
      case 'sheets.get': {
        const other = /^'(.+)'!A(\d*):([A-Z])(\d*)$/.exec(op.range);
        if (other && other[1] !== TAB) {
          const all = this.tabs.get(other[1]!.replace(/''/g, "'"));
          if (!all) return { ok: false, code: 'invalid', message: `Unable to parse range: ${op.range}` };
          if (!other[2]) return { ok: true, value: { values: all } };
          return { ok: true, value: { values: all.slice(Number(other[2]) - 1, Number(other[4])) } };
        }
        const m = /^'(.+)'!A(\d*):F(\d*)$/.exec(op.range);
        if (!m || m[1] !== TAB) return { ok: false, code: 'invalid', message: `bad range ${op.range}` };
        const all = [this.header, ...this.rows];
        if (!m[2]) return { ok: true, value: { values: all } };
        const from = Number(m[2]);
        const to = Number(m[3]);
        return { ok: true, value: { values: all.slice(from - 1, to) } };
      }
      case 'sheets.append':
        this.rows.push([...op.values[0]!]);
        return { ok: true, value: { updatedRange: `'${TAB}'!A${this.rows.length + 1}:F${this.rows.length + 1}` } };
      case 'gmail.send':
        this.outbox.push({ to: op.to, subject: op.subject, body: op.body });
        return { ok: true, value: { id: `msg-${this.outbox.length}`, threadId: 't1' } };
    }
  }

  /** Plays Muse: update the row whose task_id matches. */
  muse(taskId: string, patch: Partial<{ assigned_to: string; status: string; result: string; completed_at: string }>): void {
    const row = this.rows.find((r) => r[0] === taskId);
    if (!row) throw new Error(`no row for ${taskId}`);
    if (patch.assigned_to !== undefined) row[1] = patch.assigned_to;
    if (patch.status !== undefined) row[3] = patch.status;
    if (patch.result !== undefined) row[4] = patch.result;
    if (patch.completed_at !== undefined) row[5] = patch.completed_at;
  }
}
