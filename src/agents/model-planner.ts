/**
 * Somi's planners (M2). A ModelProvider turns a user message into a reply
 * plus tasks, and may phrase a finished agent result. Two implementations:
 * - DeterministicProvider: the existing demo planner (demo mode, and live
 *   mode without a key). Never calls a model.
 * - ClaudeProvider: asks Claude (through main) for a structured plan, then
 *   code validates every step against the capability table, assigns its
 *   approval tier, and builds ordinary tasks with the existing planners.
 *   The model proposes; code decides what runs and what needs approval.
 */
import { effectiveDoorbell } from '../shared/messages';
import { DEFAULT_PACING, planBrowserWindow, planDemoRequest, planOpenAppNamed, planOpenUrl, planPlayNamed, type DemoPacing, type DesktopPlanning, type Plan } from './demo-planner';
import { findCapability, moneyGuard, tierFor, type Tier } from './capabilities';
import type { MoneyDetails } from '../shared/money';
import { replyLanguageTag } from '../shared/language';
import { planInstinctTask, planMuseTask } from './muse-planner';
import { COURSE_CALENDAR_KIND, planCourseCalendarLive } from './course-calendar';
import { parseWorkflowInstruction } from '../shared/course-date';
import { normalizeUrl, parseBrowserInstruction } from '../shared/desktop';
import { commandToOp, describeRule, parseFocusInstruction, siteKey, type FocusCommand, type FocusOp } from '../shared/focus';
import { MAX_INSTRUCTION_LENGTH, museSettingsComplete, sheetSettingsComplete } from '../shared/muse';
import { PlannerOutput, redactForModel, type ModelBridge, type ModelErrorCode, type ModelResult, type ModelUsage, type PlannerStep } from '../shared/model';
import type { Preferences } from '../shared/schemas';
import { asksWhichConstruct, fallbackMuseRead, routePlan, type RoutedStep } from './routing';

export type TaskPlan = Extract<Plan, { kind: 'task' }>;
export interface TurnPlan {
  reply: string;
  tasks: TaskPlan[];
  /** The planner's reading of the user's message language (D-076): a BCP-47 code or "unclear". */
  userLanguage?: string;
  /** Set when the model couldn't be used at all (no key, demo, budget): the engine falls back to fixed commands. */
  unavailable?: 'not_configured' | 'demo_mode' | 'budget';
  /** Turn-level routing notes for the activity log (D-069), e.g. a rejected "which agent?" reply. */
  notes?: string[];
}

/** The routed plan before tasks are built (the routing eval stops here). */
export interface RoutedTurn {
  reply: string;
  steps: RoutedStep[];
  notes: string[];
  /** The model's own steps before the table (the routing eval compares both). */
  raw: PlannerStep[];
  userLanguage?: string;
}

/** Sent after a reply that asked the user to pick a construct (D-069). */
export const ROUTE_YOURSELF = 'Route it yourself.';

export interface PlanContext {
  /** The new user message. */
  text: string;
  /** Earlier conversation, oldest first (without the new message). */
  history: ReadonlyArray<{ role: 'user' | 'somi' | 'system'; content: string }>;
  prefs: Preferences;
  now: Date;
  randomBytes: (n: number) => Buffer;
  pacing?: DemoPacing;
  /** Google connected etc., for Muse/Instinct steps. */
  bridgeReady: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Installed-app resolution through main (D-060). */
  desktop: DesktopPlanning;
  /** null when a model call may be made; otherwise the reason it may not (budget). */
  modelAllowed: () => string | null;
  recordUsage: (purpose: 'plan' | 'phrase', outcome: string, usage: ModelUsage | undefined) => void;
  /** Sera/Seori requests already running, as code describes them (title and plain status), so the model doesn't plan them again (D-072). */
  running?: string[];
  /** Focus guard (D-074): the refusal a focus op would get, checked before the reply promises anything. */
  focus?: { precheck(op: FocusOp): string | null };
  /** Reply language (D-076), sent as a tag with the user turn. fixed: locked, or a voice turn. Default English. */
  replyLanguage?: ReplyLanguage;
}

export interface ReplyLanguage {
  code: string;
  fixed: boolean;
}

/** The tag line for a model request (D-076). */
function languageLine(lang: ReplyLanguage | undefined): string {
  return replyLanguageTag(lang?.code ?? 'en', lang?.fixed ?? false);
}

/** Context for the phrasing calls (phrase, summarize, focus line). */
export type PhraseContext = Pick<PlanContext, 'modelAllowed' | 'recordUsage' | 'replyLanguage'>;

/** The note in front of the user's message listing what's already running (D-072). */
export function runningNote(running: readonly string[] | undefined, text: string): string {
  if (!running?.length) return text;
  return `[Somi's note — already running, don't plan these again:\n${running.map((r) => `• ${r}`).join('\n')}]\n\n${text}`;
}

export interface PhraseInput {
  title: string;
  construct: 'Seori' | 'Sera';
  outcome: 'completed' | 'failed';
  /** The agent's own words (untrusted) or the failure reason. */
  result: string;
}

/** A routine's finished (or late) agent results for one summary reply (D-070). */
export interface SummaryInput {
  routine: string;
  sections: { construct: 'Seori' | 'Sera'; outcome: 'completed' | 'failed' | 'cancelled'; result: string }[];
  /** Constructs still working (named in the reply; their answers follow up later). */
  missing: ('Seori' | 'Sera')[];
  /** This is the follow-up after a partial reply. */
  followUp: boolean;
}

export interface ModelProvider {
  readonly kind: 'deterministic' | 'claude';
  plan(ctx: PlanContext): Promise<TurnPlan>;
  /** A short reply in Somi's voice, or null to keep the deterministic message. */
  phrase(input: PhraseInput, ctx: PhraseContext): Promise<string | null>;
  /** One reply summarizing a routine's results, or null to keep the code-written one. */
  summarize(input: SummaryInput, ctx: PhraseContext): Promise<string | null>;
  /** A fresh focus-guard scolding (D-074), or null to use a pre-written line. Code validates it. */
  focusLine(input: FocusLineInput, ctx: PhraseContext): Promise<string | null>;
}

/** Agent results go to the model as data only: their own delimiter tags are neutralized, identifiers redacted. */
export function asAgentResult(text: string, max = 4000): string {
  return redactForModel(text).replace(/<\/?\s*agent_result\b[^>]*>/gi, '[tag]').slice(0, max);
}

function fromPlan(plan: Plan): TurnPlan {
  return plan.kind === 'reply' ? { reply: plan.reply, tasks: [] } : { reply: plan.reply, tasks: [plan] };
}

/** Everything a fresh focus line may know (D-074): the site's name, minutes and a deadline title. Never a URL. */
export interface FocusLineInput {
  site: string;
  minutes: number | null;
  deadline: string | null;
}

export class DeterministicProvider implements ModelProvider {
  readonly kind = 'deterministic' as const;
  async focusLine(): Promise<string | null> {
    return null;
  }
  async plan(ctx: PlanContext): Promise<TurnPlan> {
    return fromPlan(await planDemoRequest(ctx.text, ctx.now, ctx.pacing ?? DEFAULT_PACING, ctx.desktop));
  }
  async phrase(): Promise<string | null> {
    return null;
  }
  async summarize(): Promise<string | null> {
    return null;
  }
}

// ---------------------------------------------------------------------------

const HISTORY_TURNS = 12;
const TURN_CHARS = 2000;

/** Recent conversation as model turns: redacted, bounded, starting with a user turn, same-role turns merged. */
export function toModelTurns(history: PlanContext['history'], text: string): { role: 'user' | 'assistant'; content: string }[] {
  const raw = [...history.filter((m) => m.role !== 'system').slice(-HISTORY_TURNS), { role: 'user' as const, content: text }];
  const turns: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of raw) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    const content = redactForModel(m.content).slice(0, TURN_CHARS).trim();
    if (!content) continue;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${content}`.slice(-TURN_CHARS * 2);
    else turns.push({ role, content });
  }
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns;
}

const ERROR_REPLY: Record<ModelErrorCode, string> = {
  not_configured:
    'I need a Claude API key for free-form requests (Settings → Model). Fixed commands still work: "Test Muse connection", "Test Instinct connection", "Ask Sera to …", "Open <site>".',
  demo_mode: 'Demo mode never calls a language model.',
  auth: 'Claude rejected my API key. Check it in Settings → Model.',
  permission: "This API key isn't allowed to use Claude Haiku 5.5. Check the key's workspace in the Anthropic Console.",
  rate_limited: 'Claude is rate-limiting me right now. Give it a minute and ask again. Fixed commands still work meanwhile.',
  overloaded: 'Claude is overloaded right now. Try again in a moment. Fixed commands still work meanwhile.',
  network: "I can't reach Claude right now (network). Fixed commands still work.",
  refusal: 'Claude declined that request, so I won’t act on it.',
  max_tokens: 'My plan ran too long to use. Try a shorter request?',
  invalid_output: "I couldn't make sense of my own plan twice in a row. Try rephrasing?",
  bad_request: 'Claude rejected the request. Nothing was started.',
  server: 'Claude returned an error. Nothing was started; try again in a bit.',
};

export function modelErrorReply(code: ModelErrorCode): string {
  return ERROR_REPLY[code];
}

const BRIDGE_SCOPES = {
  muse: ['muse.create_row', 'muse.send_email'],
  instinct: (imessage: boolean) => ['muse.create_row', ...(imessage ? ['bridge.send_imessage'] : [])],
};

/** What running one Sera/Seori task covers: its row, plus its one doorbell (email, or the automatic iMessage). */
export function bridgeScopes(agent: 'muse' | 'instinct', prefs: Preferences): string[] {
  if (agent === 'muse') return BRIDGE_SCOPES.muse;
  const doorbell = effectiveDoorbell(prefs.instinct);
  return BRIDGE_SCOPES.instinct(doorbell.doorbell === 'imessage' && doorbell.handle !== null);
}

/** A validated step → a task plan with its approval tier applied, or the reason it can't run. */
export async function buildStep(planned: PlannerStep, ctx: PlanContext): Promise<{ plan: TaskPlan; tier: Tier; money?: MoneyDetails } | { problem: string }> {
  if (!findCapability(planned)) return { problem: `I can't do "${planned.agent} ${planned.capability}" yet, so I didn't start anything for it.` };
  // Money actions (D-075): a money command planned as a read becomes act, and every money action asks.
  const guard = moneyGuard(planned, ctx.text);
  const step = guard.step;
  const spec = findCapability(step)!;
  const tier = tierFor(step, ctx.prefs, undefined, ctx.text);
  const instruction = step.instruction.trim();

  if (step.agent === 'desktop' && step.capability === 'focus_rule') {
    // Parsed and checked by code; the model's words can't loosen a focus session (D-074).
    const parsed = parseFocusInstruction(instruction);
    if (!parsed.ok) return { problem: parsed.problem };
    if (!ctx.focus) return { problem: "The focus guard isn't available right now, so I didn't change anything." };
    const op = commandToOp(parsed.command);
    const refused = ctx.focus.precheck(op);
    if (refused) return { problem: refused };
    const title = focusTitle(parsed.command);
    return {
      plan: {
        kind: 'task',
        taskKind: 'desktop',
        title,
        reply: '',
        grantScopes: [],
        grantSource: 'policy:auto',
        steps: [{ capability: 'desktop.focus_rule', title, owner: 'desktop', connectionId: 'local', input: { op }, delayMs: 0 }],
      },
      tier: 'auto',
    };
  }

  if (step.agent === 'desktop') {
    let built: Plan;
    if (step.capability === 'open_url') {
      const url = normalizeUrl(instruction);
      if (!url) return { problem: `"${instruction.slice(0, 80)}" isn't a web address I can open.` };
      built = planOpenUrl(url);
    } else if (step.capability === 'open_app') {
      built = await planOpenAppNamed(instruction, ctx.desktop);
    } else if (step.capability === 'play_spotify') {
      built = await planPlayNamed(instruction, ctx.desktop);
    } else {
      const parts = parseBrowserInstruction(instruction);
      if (!parts) return { problem: "I couldn't tell which page or browser you meant, so I didn't open anything." };
      built = await planBrowserWindow(step.capability === 'open_private' ? 'open_private' : 'open_url_in', parts.url, parts.browser, ctx.desktop);
    }
    if (built.kind !== 'task') return { problem: built.reply };
    const plan = built;
    // Local actions have no approval card; anything that would need one becomes an explicit fixed command.
    if (tier !== 'auto' && step.capability === 'play_spotify') return { problem: `I'd rather you confirm that one yourself: type "play ${instruction.slice(0, 80)}".` };
    if (tier !== 'auto') return { problem: step.capability === 'open_private' ? "I'd rather you confirm that one yourself: type \"open a private window\" with the address." : `I'd rather you confirm that one yourself: type "Open ${instruction.slice(0, 80)}".` };
    return { plan: { ...plan, grantSource: 'policy:auto' }, tier };
  }

  const settings = ctx.prefs.muse;
  if (step.capability === 'course_date_to_calendar') {
    const req = parseWorkflowInstruction(instruction);
    if (!req) return { problem: 'I need the course and which exam or assignment (for example "CSE 311 midterm 1") before I can look it up.' };
    if (!museSettingsComplete(settings)) return { problem: "Seori (Muse) isn't set up yet, so I can't add calendar events: Settings → Muse bridge." };
    const doorbell = effectiveDoorbell(ctx.prefs.instinct);
    const ready = await ctx.bridgeReady();
    if (!ready.ok) return { problem: `I can't reach Sera and Seori yet: ${ready.reason}` };
    const plan = planCourseCalendarLive(req, settings as typeof settings & { spreadsheetId: string; sheetName: string }, doorbell, ctx.now, ctx.randomBytes);
    const scopes = BRIDGE_SCOPES.instinct(doorbell.doorbell === 'imessage' && doorbell.handle !== null);
    // The tier here covers Sera's read-only lookup only; the calendar write is decided after validation.
    return tier === 'ask' ? { plan, tier } : { plan: { ...plan, grantScopes: scopes, grantSource: policySource(tier, ctx.prefs) }, tier };
  }
  const readOnly = spec.readOnly === true;
  const intent =
    step.capability === 'connection_test'
      ? ({ kind: 'connection_test' } as const)
      : ({ kind: 'general', instruction } as const);
  if (intent.kind === 'general' && (instruction.length < 3 || instruction.length > MAX_INSTRUCTION_LENGTH)) {
    return { problem: 'That request for the agent was empty or too long, so I didn’t start it.' };
  }

  let plan: Plan;
  let scopes: string[];
  if (step.agent === 'muse') {
    if (!museSettingsComplete(settings)) return { problem: "Seori (Muse) isn't set up yet: Settings → Muse bridge." };
    const ready = await ctx.bridgeReady();
    if (!ready.ok) return { problem: `I can't reach Seori yet: ${ready.reason}` };
    plan = planMuseTask(intent, settings, ctx.now, ctx.randomBytes, { readOnly, ...(guard.money ? { money: guard.money } : {}) });
    scopes = BRIDGE_SCOPES.muse;
  } else {
    if (!sheetSettingsComplete(settings)) return { problem: "Sera (Instinct) isn't set up yet: Settings → Muse bridge (shared sheet)." };
    const doorbell = effectiveDoorbell(ctx.prefs.instinct);
    const ready = await ctx.bridgeReady();
    if (!ready.ok) return { problem: `I can't reach Sera yet: ${ready.reason}` };
    plan = planInstinctTask(intent, settings as typeof settings & { spreadsheetId: string; sheetName: string }, ctx.now, ctx.randomBytes, doorbell, { readOnly, ...(guard.money ? { money: guard.money } : {}) });
    scopes = BRIDGE_SCOPES.instinct(doorbell.doorbell === 'imessage' && doorbell.handle !== null);
  }
  if (plan.kind !== 'task') return { problem: plan.reply };
  if (guard.money) {
    // Never a grant: the approval card always stops a money action, even under "Ask before: never" (D-075).
    const note = guard.relabelled
      ? 'Money action: planned as a read, but it asks to move or spend money, so Somi made it an action that always asks (D-075).'
      : 'Money action: always asks, whatever "Ask before" says (D-075).';
    return { plan: { ...plan, grantScopes: [], notes: [...(plan.notes ?? []), note] }, tier: 'ask', money: guard.money };
  }
  // ASK: no grant, so the existing approval card stops the task. AUTO: a policy grant lets it run.
  return tier === 'ask' ? { plan, tier } : { plan: { ...plan, grantScopes: scopes, grantSource: policySource(tier, ctx.prefs) }, tier };
}

/** "Focus: youtube.com: 30 min a day" — what a focus_rule step does, in code's words. */
export function focusTitle(c: FocusCommand): string {
  switch (c.action) {
    case 'add':
      return `Focus: ${describeRule({ site: c.site, kind: c.kind, limitMin: c.limitMin, schedule: c.schedule })}`;
    case 'remove':
      return `Focus: stop limiting ${siteKey(c.site)}`;
    case 'start_session':
      return `Focus session: ${c.minutes} min${c.sites.length ? ` (${c.sites.map(siteKey).join(', ')})` : ''}`;
    case 'end_session':
      return 'Focus: end the session';
  }
}

/** The grant source a policy decision records, so task history shows why it ran without asking. */
function policySource(tier: Tier, prefs: Preferences): string {
  return prefs.askBefore === 'never' ? 'policy:never_ask' : `policy:${tier}`;
}

/**
 * What happens to a created task, as code knows it: running now, or waiting
 * for approval. Null for a desktop action that runs right away: it finishes
 * almost instantly, so a "running now" line only repeats the reply (D-064).
 */
export function statusLine(plan: TaskPlan, tier: Tier, readOnly: boolean, money = false): string | null {
  if (money) return `• ${plan.title}: waiting for your approval in Tasks (money action, always asks).`;
  if (tier === 'ask') return `• ${plan.title}: waiting for your approval in Tasks.`;
  if (plan.taskKind === COURSE_CALENDAR_KIND) return `• ${plan.title}: running now. Sera looks it up first (read-only); Somi checks the answer before anything is added.`;
  if (plan.steps[0]?.capability === 'desktop.focus_rule') return `• ${plan.title}.`;
  if (plan.taskKind === 'desktop') return null;
  return `• ${plan.title}: running now${readOnly ? ', read-only' : ''}, no approval needed.`;
}

const MAX_PLAN_ATTEMPTS = 2; // one retry for unreadable output

export class ClaudeProvider implements ModelProvider {
  readonly kind = 'claude' as const;
  constructor(private readonly bridge: ModelBridge) {}

  private async call(purpose: 'plan' | 'phrase' | 'summarize' | 'focus_line', messages: { role: 'user' | 'assistant'; content: string }[], record: PlanContext['recordUsage']): Promise<ModelResult> {
    const res = await this.bridge.call({ purpose, messages });
    // Usage is kept as plan or phrase (a summary is a phrasing call).
    record(purpose === 'plan' ? 'plan' : 'phrase', res.ok ? 'ok' : res.code, res.ok ? res.usage : res.usage);
    return res;
  }

  /** One structured planning call (with one retry for unreadable output). */
  private async planOnce(messages: { role: 'user' | 'assistant'; content: string }[], ctx: PlanContext): Promise<{ output: PlannerOutput } | { turn: TurnPlan }> {
    for (let attempt = 1; attempt <= MAX_PLAN_ATTEMPTS; attempt++) {
      const res = await this.call('plan', messages, ctx.recordUsage);
      if (!res.ok) {
        if (res.code === 'not_configured' || res.code === 'demo_mode') return { turn: { reply: modelErrorReply(res.code), tasks: [], unavailable: res.code } };
        // Only unreadable output is retried; rate limits, refusals etc. are reported once.
        if (res.code === 'invalid_output' && attempt < MAX_PLAN_ATTEMPTS && !ctx.modelAllowed()) continue;
        return { turn: { reply: modelErrorReply(res.code), tasks: [] } };
      }
      const parsed = PlannerOutput.safeParse(res.output);
      if (parsed.success) return { output: parsed.data };
      if (attempt >= MAX_PLAN_ATTEMPTS || ctx.modelAllowed()) break;
    }
    return { turn: { reply: modelErrorReply('invalid_output'), tasks: [] } };
  }

  /**
   * The model's plan, corrected by code (D-069): a reply asking which
   * construct to use is rejected and re-planned once with "Route it
   * yourself."; if it still asks, Seori looks it up (read-only). Then the
   * routing table decides constructs and same-construct steps merge.
   */
  async planSteps(ctx: PlanContext): Promise<RoutedTurn | { turn: TurnPlan }> {
    const blocked = ctx.modelAllowed();
    if (blocked) return { turn: { reply: blocked, tasks: [], unavailable: 'budget' } };
    // The reply language goes with the user turn, never in the system prompt (D-076).
    const messages = toModelTurns(ctx.history, runningNote(ctx.running, `${languageLine(ctx.replyLanguage)}\n${ctx.text}`));
    const first = await this.planOnce(messages, ctx);
    if ('turn' in first) return first;
    let output = first.output;
    const notes: string[] = [];
    if (asksWhichConstruct(output.reply)) {
      notes.push('The model asked which construct to use; Somi asked it to route the request itself.');
      const retry = ctx.modelAllowed() ? null : await this.planOnce([...messages, { role: 'assistant', content: output.reply.slice(0, TURN_CHARS) }, { role: 'user', content: ROUTE_YOURSELF }], ctx);
      if (retry && 'output' in retry && !asksWhichConstruct(retry.output.reply)) output = retry.output;
      else {
        notes.push('It still did not pick one, so Seori looks it up (read-only).');
        output = { reply: "I'll have Seori look into that.", steps: [fallbackMuseRead(ctx.text)] };
      }
    }
    return { reply: output.reply, steps: routePlan(output.steps, ctx.text, ctx.prefs.routing.rules), notes, raw: output.steps, ...(output.user_language ? { userLanguage: output.user_language } : {}) };
  }

  async plan(ctx: PlanContext): Promise<TurnPlan> {
    const routed = await this.planSteps(ctx);
    if ('turn' in routed) return routed.turn;
    const tasks: TaskPlan[] = [];
    const lines: string[] = [];
    for (const { step, notes } of routed.steps) {
      const built = await buildStep(step, ctx);
      if ('problem' in built) lines.push(built.problem);
      else {
        tasks.push(notes.length ? { ...built.plan, notes } : built.plan);
        const line = statusLine(built.plan, built.tier, !built.money && findCapability(step)?.readOnly === true, !!built.money);
        if (line) lines.push(line);
      }
    }
    // Approval state is written by code, not the model: only code knows the tier (live finding, D-044).
    const reply = lines.length ? `${routed.reply}\n\n${lines.join('\n')}` : routed.reply;
    const lang = routed.userLanguage ? { userLanguage: routed.userLanguage } : {};
    return routed.notes.length ? { reply, tasks, notes: routed.notes, ...lang } : { reply, tasks, ...lang };
  }

  async focusLine(input: FocusLineInput, ctx: PhraseContext): Promise<string | null> {
    if (ctx.modelAllowed()) return null;
    const content = [
      languageLine(ctx.replyLanguage),
      `Site: ${redactForModel(input.site).slice(0, 63)}`,
      `Minutes on it today: ${input.minutes ?? 'not counted'}`,
      `Nearest deadline: ${input.deadline ? redactForModel(input.deadline).slice(0, 60) : 'none known'}`,
    ].join('\n');
    const res = await this.call('focus_line', [{ role: 'user', content }], ctx.recordUsage);
    return res.ok && res.text ? res.text : null;
  }

  async phrase(input: PhraseInput, ctx: PhraseContext): Promise<string | null> {
    if (ctx.modelAllowed()) return null;
    const content = [
      languageLine(ctx.replyLanguage),
      `Task: ${redactForModel(input.title).slice(0, 300)}`,
      `Construct: ${input.construct}`,
      `Verified status (from Somi's code): ${input.outcome}`,
      '<agent_result>',
      // The agent can't close the delimiter early: its own tags are neutralized.
      asAgentResult(input.result),
      '</agent_result>',
    ].join('\n');
    const res = await this.call('phrase', [{ role: 'user', content }], ctx.recordUsage);
    return res.ok && res.text ? res.text : null;
  }

  /** One call for the whole routine: every result in its own <agent_result> block. */
  async summarize(input: SummaryInput, ctx: PhraseContext): Promise<string | null> {
    if (ctx.modelAllowed() || input.sections.length === 0) return null;
    const per = Math.floor(6000 / input.sections.length);
    const content = [
      languageLine(ctx.replyLanguage),
      `Routine: ${redactForModel(input.routine).slice(0, 100)}`,
      input.followUp ? 'This is a follow-up: these answers arrived after your earlier partial reply.' : null,
      `Still waiting on (from Somi's code): ${input.missing.length ? [...new Set(input.missing)].join(', ') : 'nobody'}`,
      ...input.sections.flatMap((s, i) => [
        `Result ${i + 1} from ${s.construct}. Verified status (from Somi's code): ${s.outcome}`,
        '<agent_result>',
        asAgentResult(s.result, per),
        '</agent_result>',
      ]),
    ]
      .filter((l): l is string => l !== null)
      .join('\n');
    const res = await this.call('summarize', [{ role: 'user', content }], ctx.recordUsage);
    return res.ok && res.text ? res.text : null;
  }
}
