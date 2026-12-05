/**
 * The Claude provider (M2), main process only. Holds the Anthropic API key
 * (from the safeStorage secret store), builds the SDK client lazily in live
 * mode only, and makes exactly the two calls Somi needs: a structured plan
 * for a user turn and a short phrasing of a finished agent result. The task
 * runtime never touches the network or the key (D-015, D-041).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { FOCUS_LINE_SYSTEM, PHRASE_SYSTEM, PLAN_SYSTEM, SUMMARY_SYSTEM } from '../agents/persona';
import { CLAUDE_MODEL, ModelRequest, PlannerWire, redactForModel, type ModelErrorCode, type ModelResult, type ModelUsage } from '../shared/model';

/** The part of the SDK client Somi uses (tests pass a fake). */
export type ClaudeClient = Pick<Anthropic, 'messages'>;

export interface ClaudeDeps {
  /** The stored API key, or null. Read on every call so a cleared key takes effect at once. */
  getKey(): string | null;
  /** Only live mode may call the model. */
  live(): boolean;
  /** Builds the SDK client. Never called in demo mode or without a key. */
  createClient?(apiKey: string): ClaudeClient;
}

export const API_KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

const PLAN_MAX_TOKENS = 8000;
const PHRASE_MAX_TOKENS = 2000;

function defaultClient(apiKey: string): ClaudeClient {
  // No automatic retries: a rate limit or overload becomes one clear message (M2 spec).
  return new Anthropic({ apiKey, maxRetries: 0, timeout: 60_000 });
}

function usageOf(u: { input_tokens?: number | null; output_tokens?: number | null } | undefined): ModelUsage {
  return { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0 };
}

const fail = (code: ModelErrorCode, message: string, usage?: ModelUsage): ModelResult => ({ ok: false, code, message, ...(usage ? { usage } : {}) });

/** Maps SDK errors by class (never by message text). Most specific first. */
export function classifyError(err: unknown): ModelResult {
  if (err instanceof Anthropic.AuthenticationError) return fail('auth', 'The Anthropic API key was rejected.');
  if (err instanceof Anthropic.PermissionDeniedError) return fail('permission', 'The Anthropic API key is not allowed to use this model.');
  if (err instanceof Anthropic.RateLimitError) return fail('rate_limited', 'Claude is rate-limiting requests right now.');
  if (err instanceof Anthropic.OverloadedError) return fail('overloaded', 'Claude is overloaded right now.');
  // APIConnectionError (incl. timeouts) is a subclass of APIError in the TypeScript SDK: check it first.
  if (err instanceof Anthropic.APIConnectionError) return fail('network', 'Could not reach the Anthropic API.');
  if (err instanceof Anthropic.BadRequestError) return fail('bad_request', 'The Anthropic API rejected the request.');
  if (err instanceof Anthropic.APIError) return fail('server', 'The Anthropic API returned an error.');
  return fail('invalid_output', 'Claude returned output Somi could not read.');
}

export class ClaudeService {
  private client: { key: string; client: ClaudeClient } | null = null;
  constructor(private readonly deps: ClaudeDeps) {}

  /** For Settings: never exposes the key. */
  status(): { configured: boolean } {
    return { configured: this.deps.getKey() !== null };
  }

  private clientFor(key: string): ClaudeClient {
    if (this.client?.key !== key) this.client = { key, client: (this.deps.createClient ?? defaultClient)(key) };
    return this.client.client;
  }

  async call(raw: unknown): Promise<ModelResult> {
    const parsed = ModelRequest.safeParse(raw);
    if (!parsed.success) return fail('bad_request', 'Rejected: not a valid model request.');
    if (!this.deps.live()) return fail('demo_mode', 'Demo mode never calls a language model.');
    const key = this.deps.getKey();
    if (!key) return fail('not_configured', 'No Anthropic API key is set.');
    // Defense in depth: the runtime already redacted; redact again before anything leaves this Mac.
    const messages = parsed.data.messages.map((m) => ({ role: m.role, content: redactForModel(m.content) }));
    const client = this.clientFor(key);
    try {
      if (parsed.data.purpose === 'plan') {
        const res = await client.messages.parse({
          model: CLAUDE_MODEL,
          max_tokens: PLAN_MAX_TOKENS,
          system: PLAN_SYSTEM,
          messages,
          output_config: { effort: 'medium', format: zodOutputFormat(PlannerWire) },
        });
        const usage = usageOf(res.usage);
        if (res.stop_reason === 'refusal') return fail('refusal', 'Claude declined this request.', usage);
        if (res.stop_reason === 'max_tokens') return fail('max_tokens', 'Claude ran out of room before finishing.', usage);
        if (res.parsed_output === null || res.parsed_output === undefined) return fail('invalid_output', 'Claude returned a plan Somi could not read.', usage);
        return { ok: true, output: res.parsed_output, text: null, usage };
      }
      const res = await client.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: parsed.data.purpose === 'focus_line' ? 400 : PHRASE_MAX_TOKENS,
        system: parsed.data.purpose === 'summarize' ? SUMMARY_SYSTEM : parsed.data.purpose === 'focus_line' ? FOCUS_LINE_SYSTEM : PHRASE_SYSTEM,
        messages,
        output_config: { effort: 'low' },
      });
      const usage = usageOf(res.usage);
      if (res.stop_reason === 'refusal') return fail('refusal', 'Claude declined to phrase this result.', usage);
      if (res.stop_reason === 'max_tokens') return fail('max_tokens', 'Claude ran out of room before finishing.', usage);
      const text = res.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : []))
        .join('')
        .trim();
      if (!text) return fail('invalid_output', 'Claude returned an empty reply.', usage);
      const cap = parsed.data.purpose === 'summarize' ? 3000 : parsed.data.purpose === 'focus_line' ? 300 : 1200;
      return { ok: true, output: null, text: text.slice(0, cap), usage };
    } catch (err) {
      return classifyError(err);
    }
  }
}
