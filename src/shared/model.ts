/**
 * Somi's own language model (M2). The runtime never calls the network: it
 * sends a validated ModelRequest to main, which holds the API key and calls
 * the Anthropic API (src/main/claude.ts), like the Google broker (D-015).
 */
import { z } from 'zod';

/** The only model Somi uses (DECISIONS D-041). Defined once; no picker. */
export const CLAUDE_MODEL = 'claude-haiku-5-5';

// ---------------------------------------------------------------------------
// Planner output (what the model returns for a user turn)
// ---------------------------------------------------------------------------

export const PlannerAgent = z.enum(['muse', 'instinct', 'desktop']);
export type PlannerAgent = z.infer<typeof PlannerAgent>;
export const StepEffect = z.enum(['read', 'write_own', 'write_external']);
export type StepEffect = z.infer<typeof StepEffect>;

/**
 * Wire schema sent as the structured-output format. Kept free of array and
 * length limits (structured outputs support few of them); the runtime
 * re-validates with PlannerOutput, which adds the limits.
 */
export const PlannerWire = z
  .object({
    reply: z.string(),
    steps: z.array(
      z
        .object({
          agent: PlannerAgent,
          capability: z.string(),
          instruction: z.string(),
          effect: StepEffect,
          needs_user_reason: z.string().nullable(),
        })
        .strict(),
    ),
    /** The language of the user's new message (D-076): a BCP-47 code, or "unclear". */
    user_language: z.string(),
  })
  .strict();

export const PlannerStep = z
  .object({
    agent: PlannerAgent,
    capability: z.string().min(1).max(40),
    instruction: z.string().max(2000),
    effect: StepEffect,
    needs_user_reason: z.string().max(300).nullable(),
  })
  .strict();
export type PlannerStep = z.infer<typeof PlannerStep>;

/** Six since M8 (D-069): routines and multi-part requests; same-construct steps still merge into one row each. */
export const MAX_STEPS_PER_TURN = 6;
export const PlannerOutput = z
  .object({
    reply: z.string().trim().min(1).max(2000),
    steps: z.array(PlannerStep).max(MAX_STEPS_PER_TURN),
    /** Optional here so a reply without it still counts; code treats a missing value as "unclear". */
    user_language: z.string().max(35).optional(),
  })
  .strict();
export type PlannerOutput = z.infer<typeof PlannerOutput>;

// ---------------------------------------------------------------------------
// Runtime → main requests and results
// ---------------------------------------------------------------------------

const Turn = z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(8000) }).strict();

export const ModelRequest = z
  .object({
    /** plan: a user turn → PlannerOutput. phrase: one finished agent result → a short reply. summarize: a routine's results → one reply (D-070). */
    /** focus_line (D-074): one short scolding from the site name, minutes and a deadline title. */
    purpose: z.enum(['plan', 'phrase', 'summarize', 'focus_line']),
    messages: z.array(Turn).min(1).max(40),
  })
  .strict();
export type ModelRequest = z.infer<typeof ModelRequest>;

export const ModelErrorCode = z.enum([
  'demo_mode',
  'not_configured',
  'auth',
  'permission',
  'rate_limited',
  'overloaded',
  'network',
  'refusal',
  'max_tokens',
  'invalid_output',
  'bad_request',
  'server',
]);
export type ModelErrorCode = z.infer<typeof ModelErrorCode>;

export const ModelUsage = z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() });
export type ModelUsage = z.infer<typeof ModelUsage>;

export const ModelResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /** plan: the parsed structured output (re-validated by the runtime). phrase: null. */
    output: z.unknown(),
    /** phrase: the text reply. plan: null. */
    text: z.string().max(4000).nullable(),
    usage: ModelUsage,
  }),
  z.object({
    ok: z.literal(false),
    code: ModelErrorCode,
    message: z.string().max(500),
    /** Usage still billed for a refusal or a max_tokens stop. */
    usage: ModelUsage.optional(),
  }),
]);
export type ModelResult = z.infer<typeof ModelResult>;

export interface ModelBridge {
  call(request: ModelRequest): Promise<ModelResult>;
}

// ---------------------------------------------------------------------------
// What never goes to the model
// ---------------------------------------------------------------------------

/**
 * Removes personal identifiers before text leaves the runtime: email
 * addresses, phone numbers, Google Sheets links and IDs, and long opaque
 * tokens (keys, message IDs). Applied to every string sent to the model.
 */
export function redactForModel(text: string): string {
  return text
    .replace(/https?:\/\/docs\.google\.com\/spreadsheets\/[^\s)>\]]*/gi, '[sheet link]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/(?<![\w-])\+?\(?\d[\d\s().-]{8,}\d(?![\w-])/g, (m) => {
      // Phone-shaped only: 10–15 digits, and not a date or time (2026-12-02, 18:30).
      const digits = m.replace(/\D/g, '').length;
      if (digits < 10 || digits > 15 || /^\d{4}-\d{2}-\d{2}/.test(m)) return m;
      return '[phone]';
    })
    .replace(/\bsk-ant-[A-Za-z0-9_-]+/g, '[key]')
    .replace(/\b[A-Za-z0-9_-]{40,100}\b/g, '[id]');
}
