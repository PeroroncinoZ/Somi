/**
 * Sends exactly one iMessage through the Messages app's scripting `send`
 * command (main process only). The AppleScript is a fixed constant; the
 * recipient and text are passed to osascript as argv, never interpolated into
 * the script, and no shell is involved. Somi never reads Messages data.
 */
import { WakeSendRequest, type WakeSendResult } from '../shared/messages';

export interface MessagesDeps {
  platform: NodeJS.Platform;
  /** execFile-style runner: no shell. Resolves with the outcome; never rejects for a non-zero exit. */
  run(file: string, args: string[], timeoutMs: number): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>;
}

export interface MessagesPolicy {
  /** SOMI_DESKTOP_DRY_RUN / config: never send. */
  dryRun: boolean;
  /** Only live mode may send. */
  live: () => boolean;
}

export const OSASCRIPT = '/usr/bin/osascript';
/** Long enough for the first-send Automation prompt to be answered. */
export const SEND_TIMEOUT_MS = 90_000;
const SENT_MARKER = 'SOMI_SENT';

/**
 * Everything before `send` is a precheck: any error there means nothing was
 * sent. Accounts whose properties Messages can't read (observed live: -10000
 * "AppleEvent handler failed" on some accounts) are skipped. Prechecks rethrow
 * -1743 (Automation denied) and Somi's own 9000-range codes unchanged; a failed
 * participant lookup is 9003; any other precheck error is 9004, with its text.
 */
export const SEND_SCRIPT_LINES: readonly string[] = [
  'on run argv',
  'if (count of argv) is not 2 then error "Somi: expected recipient and text" number 9000',
  'set targetHandle to item 1 of argv',
  'set messageText to item 2 of argv',
  'tell application "Messages"',
  'try',
  'set svc to missing value',
  'repeat with acct in accounts',
  'try',
  'if service type of acct is iMessage and enabled of acct then set svc to contents of acct',
  'on error acctMsg number acctNum',
  'if acctNum is -1743 then error acctMsg number acctNum',
  'end try',
  'if svc is not missing value then exit repeat',
  'end repeat',
  'if svc is missing value then error "Somi: no enabled iMessage account in Messages" number 9001',
  'if connection status of svc is not connected then error "Somi: iMessage is not connected in Messages" number 9002',
  'try',
  'set recipient to participant targetHandle of svc',
  'on error lookupMsg number lookupNum',
  'if lookupNum is -1743 then error lookupMsg number lookupNum',
  'error "Somi: Messages could not find this recipient: " & lookupMsg number 9003',
  'end try',
  'on error errMsg number errNum',
  'if errNum is -1743 or (errNum ≥ 9000 and errNum < 9100) then error errMsg number errNum',
  'error "Somi: Messages check failed: " & errMsg number 9004',
  'end try',
  'send messageText to recipient',
  'end tell',
  `return "${SENT_MARKER}"`,
  'end run',
];

/** osascript argv: each script line as its own -e, then the arguments for `on run argv`. */
export function osascriptArgs(request: WakeSendRequest): string[] {
  return [...SEND_SCRIPT_LINES.flatMap((line) => ['-e', line]), request.to, request.text];
}

export class MessagesExecutor {
  constructor(
    private readonly deps: MessagesDeps,
    private readonly policy: MessagesPolicy,
  ) {}

  async send(raw: unknown): Promise<WakeSendResult> {
    const parsed = WakeSendRequest.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'invalid', message: 'Rejected: the recipient or text is not allowed.' };
    if (this.deps.platform !== 'darwin') return { ok: false, code: 'unavailable', message: `iMessage sending needs macOS (this host is ${this.deps.platform}).` };
    if (!this.policy.live()) return { ok: false, code: 'demo_mode', message: 'Demo mode never sends messages.' };
    if (this.policy.dryRun) return { ok: false, code: 'dry_run', message: 'Dry-run mode (SOMI_DESKTOP_DRY_RUN): Somi did not send the message.' };

    let out: Awaited<ReturnType<MessagesDeps['run']>>;
    try {
      out = await this.deps.run(OSASCRIPT, osascriptArgs(parsed.data), SEND_TIMEOUT_MS);
    } catch {
      return { ok: false, code: 'uncertain', message: 'osascript could not be run to completion.' };
    }
    return classifyOsascript(out);
  }
}

/** The AppleScript error text after "Somi: …: ", bounded, for the user to see. */
function detail(stderr: string): string {
  const m = /Somi: [^:]+: (.+) \(\d+\)\s*$/.exec(stderr.trim());
  return m?.[1] ? ` (Messages said: ${m[1].slice(0, 200)})` : '';
}

/** Maps an osascript outcome to a send result. Only errors raised by the prechecks count as definitely not sent. */
export function classifyOsascript(out: { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }): WakeSendResult {
  if (out.timedOut) return { ok: false, code: 'uncertain', message: 'Messages did not finish within 90 s.' };
  if (out.exitCode === 0 && out.stdout.trim() === SENT_MARKER) return { ok: true };
  if (out.exitCode === 0) return { ok: false, code: 'uncertain', message: 'osascript finished without confirming the send.' };
  const num = /\((-?\d+)\)\s*$/.exec(out.stderr.trim())?.[1];
  switch (num) {
    case '-1743':
      return {
        ok: false,
        code: 'permission_denied',
        message: 'macOS did not allow Somi to control Messages (System Settings → Privacy & Security → Automation).',
      };
    case '9001':
    case '9002':
      return { ok: false, code: 'not_signed_in', message: 'Messages has no connected iMessage account on this Mac.' };
    case '9003':
      return { ok: false, code: 'unknown_handle', message: `Messages couldn't find Instinct's handle on your iMessage account.${detail(out.stderr)}` };
    case '9004':
      return { ok: false, code: 'unavailable', message: `Messages failed a check before sending, so nothing was sent.${detail(out.stderr)}` };
    case '9000':
      return { ok: false, code: 'invalid', message: 'The send script received unexpected arguments.' };
    default:
      return { ok: false, code: 'uncertain', message: 'Messages reported an error while sending; the message may or may not have gone out.' };
  }
}
