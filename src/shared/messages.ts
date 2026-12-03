/**
 * Automatic Instinct doorbell (SOMI_DESIGN.md §4b): Somi asks the macOS
 * Messages app to send Instinct the fixed wake message. Only main executes the
 * send; the runtime asks for it with a validated request. Somi never reads
 * the Messages database; the Sheet stays the only reply channel.
 */
import { z } from 'zod';

/**
 * Normalizes an iMessage handle: a phone number (optional +, 7–15 digits after
 * removing spaces, dots, dashes and parentheses) or an email address.
 * Returns null for anything else.
 */
export function normalizeHandle(raw: string): string | null {
  const t = raw.trim();
  if (t.length === 0 || t.length > 254) return null;
  if (t.includes('@')) {
    return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(t) ? t.toLowerCase() : null;
  }
  const stripped = t.replace(/[\s().-]/g, '');
  return /^\+?[0-9]{7,15}$/.test(stripped) ? stripped : null;
}

/** A handle already in normalized form. */
export const ImessageHandle = z.string().refine((s) => normalizeHandle(s) === s, 'not a phone number or email address');

export const InstinctDoorbell = z.enum(['manual', 'imessage']);
export type InstinctDoorbell = z.infer<typeof InstinctDoorbell>;

export const InstinctSettings = z.object({
  doorbell: InstinctDoorbell,
  handle: ImessageHandle.nullable(),
});
export type InstinctSettings = z.infer<typeof InstinctSettings>;
/** iMessage by default (D-066): automatic as soon as Sera's handle is set; until then the manual doorbell. */
export const DEFAULT_INSTINCT_SETTINGS: InstinctSettings = { doorbell: 'imessage', handle: null };

/** The doorbell a new task actually uses: iMessage only with a handle, else manual (never a refusal). */
export function effectiveDoorbell(s: InstinctSettings): InstinctSettings {
  return s.doorbell === 'imessage' && s.handle ? s : { doorbell: 'manual', handle: s.handle };
}

/** The only text Somi may send: the wake template with a real task ID and Sheets row link. */
export const WAKE_MESSAGE_PATTERN =
  /^Somi task SOMI-\d{8}-[0-9A-HJKMNP-TV-Z]{8}\. Row: https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,100}\/edit(#gid=\d+(&range=A\d+:F\d+)?)? — follow the instruction in that row\. Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result\.$/;

export const WakeSendRequest = z
  .object({
    to: ImessageHandle,
    text: z.string().max(500).regex(WAKE_MESSAGE_PATTERN, 'not the wake message template'),
  })
  .strict();
export type WakeSendRequest = z.infer<typeof WakeSendRequest>;

/**
 * Failure codes. Everything except `uncertain` means the message was
 * definitely not sent (the error came before Messages' send command ran).
 */
export const WakeSendErrorCode = z.enum(['permission_denied', 'not_signed_in', 'unknown_handle', 'unavailable', 'dry_run', 'demo_mode', 'invalid', 'uncertain']);
export type WakeSendErrorCode = z.infer<typeof WakeSendErrorCode>;

export const WakeSendResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: WakeSendErrorCode, message: z.string().max(500) }),
]);
export type WakeSendResult = z.infer<typeof WakeSendResult>;

export interface MessagesBridge {
  send(request: WakeSendRequest): Promise<WakeSendResult>;
}
