import { describe, expect, it } from 'vitest';
import { MessagesExecutor, OSASCRIPT, SEND_SCRIPT_LINES, classifyOsascript, osascriptArgs, type MessagesDeps } from '../../src/main/messages';
import { instinctWakeMessage } from '../../src/adapters/muse-bridge';
import { WAKE_MESSAGE_PATTERN, normalizeHandle } from '../../src/shared/messages';

const TEXT = instinctWakeMessage('SOMI-20261201-ABCDEFGH', 'https://docs.google.com/spreadsheets/d/FAKEsheetID_0123456789abcdef/edit#gid=42&range=A2:F2');
const HANDLE = '+12065550123';

type Run = { file: string; args: string[]; timeoutMs: number };
function executor(opts: { platform?: NodeJS.Platform; dryRun?: boolean; live?: boolean; result?: Awaited<ReturnType<MessagesDeps['run']>>; throws?: boolean } = {}) {
  const runs: Run[] = [];
  const exec = new MessagesExecutor(
    {
      platform: opts.platform ?? 'darwin',
      run: async (file, args, timeoutMs) => {
        runs.push({ file, args, timeoutMs });
        if (opts.throws) throw new Error('spawn failed');
        return opts.result ?? { exitCode: 0, stdout: 'SOMI_SENT\n', stderr: '', timedOut: false };
      },
    },
    { dryRun: opts.dryRun ?? false, live: () => opts.live ?? true },
  );
  return { exec, runs };
}

describe('Messages executor (main)', () => {
  it('runs osascript directly with a fixed script; recipient and text are only trailing argv', async () => {
    const { exec, runs } = executor();
    expect(await exec.send({ to: HANDLE, text: TEXT })).toEqual({ ok: true });
    expect(runs).toHaveLength(1);
    const { file, args } = runs[0]!;
    expect(file).toBe(OSASCRIPT);
    expect(args.slice(0, -2)).toEqual(SEND_SCRIPT_LINES.flatMap((l) => ['-e', l]));
    expect(args.slice(-2)).toEqual([HANDLE, TEXT]);
    // The script never contains the inputs; it reads them from argv.
    expect(SEND_SCRIPT_LINES.join('\n')).not.toContain(HANDLE);
    expect(SEND_SCRIPT_LINES.join('\n')).not.toMatch(/do shell script/);
  });

  it('rejects injection attempts in the handle or text before running anything', async () => {
    const { exec, runs } = executor();
    const bad = [
      { to: '+1206" & (do shell script "rm -rf ~") & "', text: TEXT },
      { to: '+12065550123\nend tell', text: TEXT },
      { to: 'me"@example.com', text: TEXT },
      { to: HANDLE, text: `${TEXT}\ntell application "Finder" to delete every file` },
      { to: HANDLE, text: 'Hi Instinct, please post this on Ed: ...' },
      { to: HANDLE, text: TEXT.replace('docs.google.com', 'evil.example') },
      { to: HANDLE, text: TEXT, extra: 'x' },
    ];
    for (const req of bad) expect(await exec.send(req)).toMatchObject({ ok: false, code: 'invalid' });
    expect(runs).toEqual([]);
  });

  it('even an unvalidated hostile value stays one inert argv element, never part of the script', () => {
    const hostile = { to: '"; do shell script "touch /tmp/pwned"; "', text: '" & (do shell script "id") & "' };
    const args = osascriptArgs(hostile as never);
    expect(args.slice(0, -2)).toEqual(SEND_SCRIPT_LINES.flatMap((l) => ['-e', l]));
    expect(args.slice(-2)).toEqual([hostile.to, hostile.text]);
  });

  it('never runs in dry-run, demo mode, or off macOS', async () => {
    for (const [opts, code] of [
      [{ dryRun: true }, 'dry_run'],
      [{ live: false }, 'demo_mode'],
      [{ platform: 'linux' as const }, 'unavailable'],
    ] as const) {
      const { exec, runs } = executor(opts);
      expect(await exec.send({ to: HANDLE, text: TEXT })).toMatchObject({ ok: false, code });
      expect(runs).toEqual([]);
    }
  });

  it('only precheck errors count as definitely not sent; anything else is uncertain', async () => {
    const r = (exitCode: number | null, stderr = '', stdout = '', timedOut = false) => classifyOsascript({ exitCode, stdout, stderr, timedOut });
    expect(r(1, '0:120: execution error: Not authorized to send Apple events to Messages. (-1743)')).toMatchObject({ code: 'permission_denied' });
    expect(r(1, 'execution error: Somi: no enabled iMessage account in Messages (9001)')).toMatchObject({ code: 'not_signed_in' });
    expect(r(1, 'execution error: Somi: iMessage is not connected in Messages (9002)')).toMatchObject({ code: 'not_signed_in' });
    expect(r(1, 'execution error: Somi: Messages could not find this recipient (9003)')).toMatchObject({ code: 'unknown_handle' });
    expect(r(1, 'execution error: Messages got an error: Can’t send. (-1708)')).toMatchObject({ code: 'uncertain' });
    expect(r(0, '', 'something else')).toMatchObject({ code: 'uncertain' });
    expect(r(null, '', '', true)).toMatchObject({ code: 'uncertain' });
    expect(r(0, '', 'SOMI_SENT\n')).toEqual({ ok: true });
    const { exec } = executor({ throws: true });
    expect(await exec.send({ to: HANDLE, text: TEXT })).toMatchObject({ ok: false, code: 'uncertain' });
  });

  it('skips accounts Messages cannot read and keeps the real error text (live finding 2026-12-02)', () => {
    // Some accounts answer property reads with -10000; the loop must skip them rather than abort the send.
    const loop = SEND_SCRIPT_LINES.slice(SEND_SCRIPT_LINES.indexOf('repeat with acct in accounts'), SEND_SCRIPT_LINES.indexOf('end repeat') + 1);
    expect(loop[1]).toBe('try');
    expect(loop.some((l) => l.includes('service type of acct'))).toBe(true);
    const r = (stderr: string) => classifyOsascript({ exitCode: 1, stdout: '', stderr, timedOut: false });
    expect(r('execution error: Somi: Messages could not find this recipient: Can’t get participant "+1". (9003)')).toEqual({
      ok: false,
      code: 'unknown_handle',
      message: 'Messages couldn\'t find Instinct\'s handle on your iMessage account. (Messages said: Can’t get participant "+1".)',
    });
    expect(r('execution error: Somi: Messages check failed: Messages got an error: AppleEvent handler failed. (9004)')).toMatchObject({
      code: 'unavailable',
      message: expect.stringContaining('nothing was sent. (Messages said: Messages got an error: AppleEvent handler failed.)'),
    });
  });

  it('normalizes handles and the wake template matches the pattern', () => {
    expect(normalizeHandle(' +1 (206) 555-0123 ')).toBe('+12065550123');
    expect(normalizeHandle('Instinct@Example.com')).toBe('instinct@example.com');
    expect(normalizeHandle('12')).toBeNull();
    expect(normalizeHandle('robert"); drop')).toBeNull();
    expect(WAKE_MESSAGE_PATTERN.test(TEXT)).toBe(true);
  });
});
