/**
 * Main-process Google broker. The runtime asks for a small, validated set of
 * operations; this module attaches the access token, performs the HTTP call
 * against official endpoints, and returns a classified result. Tokens never
 * leave this module. Demo mode refuses every operation without a request.
 *
 * Endpoints (verified 2026-11-28):
 *  - Sheets values.get / values.append, spreadsheets.get
 *    https://developers.google.com/workspace/sheets/api/reference/rest
 *  - Gmail users.messages.send (raw base64url RFC 2822)
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
 */
import {
  GoogleOp,
  SheetsGetValue,
  SheetsMetaValue,
  a1,
  headerProblems,
  parseSpreadsheetId,
  type GoogleErrorCode,
  type GoogleOpResult,
  type SheetCheckResult,
} from '../../shared/muse';
import { GoogleAuth, GoogleAuthError } from './oauth';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const GMAIL_SEND = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const REQUEST_TIMEOUT_MS = 20_000;

type Fail = Extract<GoogleOpResult, { ok: false }>;
const fail = (code: GoogleErrorCode, message: string, retryAfterMs?: number): Fail => ({ ok: false, code, message, ...(retryAfterMs ? { retryAfterMs } : {}) });

export class GoogleService {
  constructor(
    private readonly auth: GoogleAuth,
    private readonly fetchImpl: typeof fetch,
    private readonly isLive: () => boolean,
  ) {}

  async execute(raw: unknown): Promise<GoogleOpResult> {
    const parsed = GoogleOp.safeParse(raw);
    if (!parsed.success) return fail('invalid', 'Rejected: not a valid Google operation.');
    const op = parsed.data;
    if (!this.isLive()) return fail('demo_mode', 'Demo mode never contacts Google.');

    if (op.op === 'status') {
      const s = this.auth.status();
      return { ok: true, value: { connected: s.connected, email: s.email, scopesOk: s.scopesOk } };
    }

    switch (op.op) {
      case 'sheets.meta':
        return this.request('GET', `${SHEETS}/${op.spreadsheetId}?fields=${encodeURIComponent('properties.title,sheets.properties(sheetId,title)')}`, undefined, (j) => {
          const body = j as { properties?: { title?: string }; sheets?: { properties?: { sheetId?: number; title?: string } }[] };
          return {
            title: body.properties?.title ?? '',
            sheets: (body.sheets ?? []).map((s) => ({ sheetId: s.properties?.sheetId ?? 0, title: s.properties?.title ?? '' })),
          };
        });
      case 'sheets.get':
        return this.request('GET', `${SHEETS}/${op.spreadsheetId}/values/${encodeURIComponent(op.range)}?majorDimension=ROWS`, undefined, (j) => ({
          values: ((j as { values?: unknown[][] }).values ?? []) as unknown[][],
        }));
      case 'sheets.append':
        // RAW: values are stored as typed, so text such as "=IMPORTXML(...)" is never evaluated as a formula.
        return this.request(
          'POST',
          `${SHEETS}/${op.spreadsheetId}/values/${encodeURIComponent(op.range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { majorDimension: 'ROWS', values: op.values },
          (j) => ({ updatedRange: (j as { updates?: { updatedRange?: string } }).updates?.updatedRange ?? '' }),
        );
      case 'gmail.send': {
        const from = this.auth.status().email;
        if (!from) return fail('not_connected', 'The connected Google account has no known email address.');
        return this.request('POST', GMAIL_SEND, { raw: buildRawEmail({ from, to: op.to, subject: op.subject, body: op.body }) }, (j) => {
          const m = j as { id?: string; threadId?: string };
          return { id: m.id ?? '', threadId: m.threadId };
        });
      }
    }
  }

  /** Settings "Check sheet": metadata plus header validation, read-only. */
  async checkSheet(spreadsheet: string, sheetName: string | null): Promise<SheetCheckResult & { spreadsheetId: string }> {
    const spreadsheetId = parseSpreadsheetId(spreadsheet);
    if (!spreadsheetId) throw new Error('That is not a Google Sheets link or spreadsheet ID.');
    const meta = await this.execute({ op: 'sheets.meta', spreadsheetId });
    if (!meta.ok) throw new Error(meta.message);
    const m = SheetsMetaValue.parse(meta.value);
    const tabs = m.sheets.map((s) => s.title);
    const candidates = sheetName ? [sheetName] : tabs;
    for (const tab of candidates) {
      if (!tabs.includes(tab)) return { spreadsheetId, title: m.title, sheetName: null, headerOk: false, problems: [`No tab named "${tab}".`], tabs };
      const header = await this.execute({ op: 'sheets.get', spreadsheetId, range: a1(tab, 'A1:F1') });
      if (!header.ok) throw new Error(header.message);
      const problems = headerProblems(SheetsGetValue.parse(header.value).values[0]);
      if (problems.length === 0) return { spreadsheetId, title: m.title, sheetName: tab, headerOk: true, problems: [], tabs };
      if (sheetName) return { spreadsheetId, title: m.title, sheetName: tab, headerOk: false, problems, tabs };
    }
    return { spreadsheetId, title: m.title, sheetName: null, headerOk: false, problems: ['No tab has the header task_id | assigned_to | instruction | status | result | completed_at.'], tabs };
  }

  private async request(method: 'GET' | 'POST', url: string, body: unknown, map: (json: unknown) => unknown): Promise<GoogleOpResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string;
      try {
        token = await this.auth.accessToken(attempt > 0);
      } catch (e) {
        if (e instanceof GoogleAuthError) {
          if (e.code === 'network') return fail('network', e.message);
          return fail(e.code === 'not_connected' || e.code === 'not_configured' ? 'not_connected' : 'auth', e.message);
        }
        return fail('auth', 'Could not obtain a Google access token.');
      }
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (e) {
        const name = (e as Error).name;
        return name === 'TimeoutError' || name === 'AbortError'
          ? fail('timeout', 'Google did not respond in time.')
          : fail('network', 'Could not reach Google.');
      }
      // 401 before the request was accepted: refresh once and retry (safe — nothing was applied).
      if (res.status === 401 && attempt === 0) continue;
      const json = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } } | null;
      if (res.ok) return { ok: true, value: map(json) };
      const message = sanitize(json?.error?.message ?? `HTTP ${res.status}`);
      const reason = json?.error?.errors?.[0]?.reason ?? json?.error?.status ?? '';
      if (res.status === 401) return fail('auth', message);
      if (res.status === 429 || /rateLimitExceeded|RESOURCE_EXHAUSTED/i.test(reason)) {
        const ra = Number(res.headers.get('retry-after'));
        return fail('rate_limited', message, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
      }
      if (res.status === 403) return fail('permission', message);
      if (res.status === 404) return fail('not_found', message);
      if (res.status >= 500) return fail('server', message);
      return fail('invalid', message);
    }
    return fail('auth', 'Google rejected the credentials.');
  }
}

function sanitize(s: string): string {
  return s.replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * RFC 2822 message, base64url-encoded for Gmail's `raw` field. Header values
 * are rejected if they contain line breaks (no header injection); the body
 * is base64 encoded so any text is transported verbatim.
 */
export function buildRawEmail(m: { from: string; to: string; subject: string; body: string }): string {
  for (const v of [m.from, m.to, m.subject]) {
    if (/[\r\n]/.test(v)) throw new Error('Header values must not contain line breaks.');
  }
  const subject = /^[\x20-\x7e]*$/.test(m.subject) ? m.subject : `=?UTF-8?B?${Buffer.from(m.subject, 'utf8').toString('base64')}?=`;
  const bodyB64 = Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  const message = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    bodyB64,
  ].join('\r\n');
  return Buffer.from(message, 'utf8').toString('base64url');
}
