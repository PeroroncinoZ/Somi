import { describe, expect, it, vi } from 'vitest';
import { GoogleService, buildRawEmail } from '../../src/main/google/service';
import type { GoogleAuth } from '../../src/main/google/oauth';
import { GoogleAuthError } from '../../src/main/google/oauth';

const SHEET = 'FAKEsheetID_0123456789abcdef';

function authStub(over: Partial<{ token: () => Promise<string> }> = {}) {
  return {
    status: () => ({ clientConfigured: true, connected: true, email: 'me@example.com', scopesOk: true }),
    accessToken: vi.fn(over.token ?? (async () => 'tok')),
  } as unknown as GoogleAuth;
}

const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('GoogleService broker', () => {
  it('refuses every operation in demo mode without any request', async () => {
    const fetch = vi.fn();
    const svc = new GoogleService(authStub(), fetch as never, () => false);
    expect(await svc.execute({ op: 'status' })).toMatchObject({ ok: false, code: 'demo_mode' });
    expect(await svc.execute({ op: 'gmail.send', to: 'a@b.co', subject: 's', body: 'b' })).toMatchObject({ ok: false, code: 'demo_mode' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects malformed operations', async () => {
    const fetch = vi.fn();
    const svc = new GoogleService(authStub(), fetch as never, () => true);
    for (const op of [
      { op: 'drive.delete', fileId: 'x' },
      { op: 'gmail.send', to: 'a@b.co', subject: 'hi\r\nBcc: everyone@example.com', body: 'x' },
      { op: 'gmail.send', to: 'not an email', subject: 's', body: 'b' },
      { op: 'sheets.append', spreadsheetId: '../../etc', range: 'A:F', values: [['x']] },
      { op: 'sheets.append', spreadsheetId: SHEET, range: 'A:F', values: [['a'], ['b']] },
    ]) {
      expect((await svc.execute(op)).ok).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('appends with RAW input (no formula evaluation) and returns the updated range', async () => {
    const fetch = vi.fn(async () => res(200, { updates: { updatedRange: "'Queue'!A5:F5" } }));
    const svc = new GoogleService(authStub(), fetch as never, () => true);
    const out = await svc.execute({ op: 'sheets.append', spreadsheetId: SHEET, range: "'Queue'!A:F", values: [['=HYPERLINK("x")', 'muse']] });
    expect(out).toEqual({ ok: true, value: { updatedRange: "'Queue'!A5:F5" } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/v4/spreadsheets/${SHEET}/values/`);
    expect(url).toContain('valueInputOption=RAW');
    expect(url).toContain('insertDataOption=INSERT_ROWS');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('classifies errors so writes can tell uncertain from definite failure', async () => {
    const cases: [Response | Error, string][] = [
      [res(500), 'server'],
      [res(429, {}, { 'retry-after': '7' }), 'rate_limited'],
      [res(403, { error: { message: 'no access' } }), 'permission'],
      [res(404), 'not_found'],
      [res(400), 'invalid'],
      [Object.assign(new Error('t'), { name: 'TimeoutError' }), 'timeout'],
      [new TypeError('fetch failed'), 'network'],
    ];
    for (const [outcome, code] of cases) {
      const fetch = vi.fn(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome.clone();
      });
      const svc = new GoogleService(authStub(), fetch as never, () => true);
      const r = await svc.execute({ op: 'sheets.get', spreadsheetId: SHEET, range: "'Q'!A1:F1" });
      expect(r).toMatchObject({ ok: false, code });
      if (code === 'rate_limited') expect(r).toMatchObject({ retryAfterMs: 7000 });
    }
  });

  it('refreshes once on 401, then reports auth', async () => {
    const fetch = vi.fn(async () => res(401));
    const auth = authStub();
    const svc = new GoogleService(auth, fetch as never, () => true);
    expect(await svc.execute({ op: 'sheets.get', spreadsheetId: SHEET, range: "'Q'!A1:F1" })).toMatchObject({ ok: false, code: 'auth' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((auth.accessToken as ReturnType<typeof vi.fn>).mock.calls).toEqual([[false], [true]]);
  });

  it('maps a missing connection to not_connected', async () => {
    const svc = new GoogleService(authStub({ token: async () => { throw new GoogleAuthError('not_connected', 'no'); } }), vi.fn() as never, () => true);
    expect(await svc.execute({ op: 'sheets.meta', spreadsheetId: SHEET })).toMatchObject({ ok: false, code: 'not_connected' });
  });

  it('builds a base64url RFC 2822 email with a base64 body', () => {
    const raw = buildRawEmail({ from: 'me@example.com', to: 'muse@muse.example', subject: 'Somi task SOMI-1', body: 'Line 1\nÜnïcode ✓' });
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    expect(text).toMatch(/^From: me@example.com\r\nTo: muse@muse.example\r\nSubject: Somi task SOMI-1\r\n/);
    expect(text).toContain('Content-Transfer-Encoding: base64');
    const body = text.split('\r\n\r\n')[1]!;
    expect(Buffer.from(body, 'base64').toString('utf8')).toBe('Line 1\r\nÜnïcode ✓');
    expect(() => buildRawEmail({ from: 'a@b.co', to: 'c@d.co\r\nBcc: x@y.z', subject: 's', body: 'b' })).toThrow();
  });
});
