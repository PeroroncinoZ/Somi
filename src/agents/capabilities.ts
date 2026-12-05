/**
 * What Somi's model planner may ask for (M2), and how much approval each step
 * needs. Code owns both tables: the model picks a capability and declares an
 * effect, code validates the pair and assigns the tier. The model's effect can
 * raise a tier, never lower it (SOMI_DESIGN.md §7a, DECISIONS D-042).
 */
import type { PlannerAgent, PlannerStep, StepEffect } from '../shared/model';
import type { Preferences } from '../shared/schemas';
import { calendarMatches, parseWorkflowInstruction } from '../shared/course-date';
import { isMoneyCommand, mentionsMoney, moneyDetails, type MoneyDetails } from '../shared/money';

export type Tier = 'auto' | 'auto_notify' | 'ask';

export interface CapabilitySpec {
  agent: PlannerAgent;
  capability: string;
  /** Shown to the model in the planning prompt. */
  description: string;
  /** The least approval this capability ever gets, whatever the model says. */
  baseTier: Tier;
  /** Read-only agent work: the row gets the fixed read-only clause. */
  readOnly?: boolean;
  /** For write_own capabilities: does this step act on a resource the user saved as theirs? */
  matchesSavedResource?: (step: PlannerStep, prefs: Preferences) => boolean;
  /** A code-owned workflow whose write is approved later, from validated facts (course_date_to_calendar). */
  gatesWritesLater?: boolean;
}

export const CAPABILITIES: readonly CapabilitySpec[] = [
  { agent: 'desktop', capability: 'open_url', description: 'Open one http(s) web page in the default browser. instruction = the URL.', baseTier: 'auto' },
  { agent: 'desktop', capability: 'open_app', description: 'Open any installed app on this Mac. instruction = the app name as the user said it.', baseTier: 'auto' },
  {
    agent: 'desktop',
    capability: 'play_spotify',
    description: 'Play a Spotify playlist in the Spotify app (opening Spotify if needed). instruction = the playlist name exactly as the user said it, or the Spotify link they gave.',
    baseTier: 'auto',
  },
  {
    agent: 'desktop',
    capability: 'open_private',
    description: 'Open a private (incognito) browser window, blank or with one http(s) page. instruction = "url=<http(s) url or empty>; browser=<browser name or empty>". Leave browser empty unless the user named one.',
    baseTier: 'auto',
  },
  {
    agent: 'desktop',
    capability: 'open_url_in',
    description: 'Open a web page (or just the browser) in a normal window of a browser the user named. instruction = "url=<http(s) url or empty>; browser=<browser name>".',
    baseTier: 'auto',
  },
  {
    agent: 'desktop',
    capability: 'focus_rule',
    description:
      'Block or limit websites in the user\'s browser, or start a focus session (Somi nags, then covers the site). instruction = "action=add|remove|start_session|end_session; site=<domain>; limit_min=<n>; schedule=<days hh:mm-hh:mm>; minutes=<n>". add: one site, plus limit_min for a daily limit or schedule (e.g. "mon-fri 09:00-17:00") for set hours, neither for always blocked. remove: one site. start_session: minutes, and site as a comma-separated list (empty → the sites the user already limits). Leave out fields that don\'t apply.',
    baseTier: 'auto',
  },
  { agent: 'muse', capability: 'connection_test', description: 'Check that Seori (Muse) answers through the task sheet. instruction = "".', baseTier: 'auto' },
  {
    agent: 'muse',
    capability: 'read',
    description: 'Ask Seori (Muse) to search the web, research or summarize, check the calendar, email or reminders, or look at Facebook or Instagram, changing nothing. instruction = a self-contained request.',
    baseTier: 'auto',
    readOnly: true,
  },
  { agent: 'muse', capability: 'act', description: 'Ask Seori (Muse) to create or change calendar events and reminders, send email, post or message on Facebook or Instagram, or do errands such as bookings, or anything else that changes, creates, sends or deletes something outside course sites. instruction = a self-contained request.', baseTier: 'ask' },
  { agent: 'instinct', capability: 'connection_test', description: 'Check that Sera (Instinct) answers through the task sheet. instruction = "".', baseTier: 'auto' },
  {
    agent: 'instinct',
    capability: 'read',
    description: 'Ask Sera (Instinct) to look something up on Ed, Canvas, Gradescope, other UW sign-in sites, or the user\'s bank account, changing nothing. instruction = a self-contained request.',
    baseTier: 'auto',
    readOnly: true,
  },
  {
    agent: 'instinct',
    capability: 'course_date_to_calendar',
    description:
      'Look up a course date (exam, quiz, due date) on Ed, Canvas or Gradescope with Sera, then have Seori add it to the user\'s calendar. instruction = "course=<course>; item=<which exam or assignment>", plus "; calendar=<name>" only if the user named a calendar.',
    baseTier: 'auto',
    gatesWritesLater: true,
    matchesSavedResource: (step, prefs) => calendarMatches(prefs.calendarName, parseWorkflowInstruction(step.instruction)?.calendar ?? null),
  },
  {
    agent: 'instinct',
    capability: 'act',
    description: 'Ask Sera (Instinct) to post, reply, submit or change anything on Ed, Canvas, Gradescope, other UW sign-in sites, or the user\'s bank account. instruction = a self-contained request.',
    baseTier: 'ask',
  },
];

/** Appended to read-only agent rows (user-specified wording; Instinct and Muse may still ignore it: D-042). */
export const READ_ONLY_CLAUSE =
  'Read only: do not post, submit, send, buy, delete or change anything; if the task needs that, set needs_input and explain.';

export function findCapability(step: Pick<PlannerStep, 'agent' | 'capability'>, table: readonly CapabilitySpec[] = CAPABILITIES): CapabilitySpec | null {
  return table.find((c) => c.agent === step.agent && c.capability === step.capability) ?? null;
}

const RANK: Record<Tier, number> = { auto: 0, auto_notify: 1, ask: 2 };
const higher = (a: Tier, b: Tier): Tier => (RANK[a] >= RANK[b] ? a : b);

function tierForEffect(effect: StepEffect, spec: CapabilitySpec, step: PlannerStep, prefs: Preferences): Tier {
  if (effect === 'read') return 'auto';
  // The workflow's lookup is read-only; its calendar write gets its own tier after validation (D-046).
  if (spec.gatesWritesLater && effect === 'write_own') return 'auto';
  if (effect === 'write_own') return spec.matchesSavedResource?.(step, prefs) ? 'auto_notify' : 'ask';
  return 'ask';
}

export interface MoneyGuard {
  /** The step to build: a money command planned as a read becomes act + write_external. */
  step: PlannerStep;
  /** Set when this is a money action: it always asks (D-075). */
  money: MoneyDetails | null;
  /** The planner called it a read; code changed it to act. */
  relabelled: boolean;
}

/**
 * Money actions always ask (D-075), whatever "Ask before" says and whatever
 * grants exist:
 * - a Sera/Seori step that changes something (act, or a write effect) whose
 *   instruction or the user's message mentions money;
 * - a read step whose instruction is a money command ("pay my rent"): it's
 *   relabelled act, so it also loses the read-only fast path.
 * Read phrasing ("show my payments") stays a read.
 */
export function moneyGuard(step: PlannerStep, userText = ''): MoneyGuard {
  if (step.agent === 'desktop' || (step.capability !== 'read' && step.capability !== 'act')) return { step, money: null, relabelled: false };
  if (step.capability === 'read' && isMoneyCommand(step.instruction)) {
    return { step: { ...step, capability: 'act', effect: 'write_external' }, money: moneyDetails(step.instruction), relabelled: true };
  }
  const changes = step.capability === 'act' || step.effect !== 'read';
  if (changes && (mentionsMoney(step.instruction) || mentionsMoney(userText))) {
    const fromStep = moneyDetails(step.instruction);
    const fromUser = moneyDetails(userText);
    return { step, money: { amount: fromStep.amount ?? fromUser.amount, destination: fromStep.destination ?? fromUser.destination }, relabelled: false };
  }
  return { step, money: null, relabelled: false };
}

/**
 * The approval a step needs. Unknown capabilities always ask (and the planner
 * refuses to build them). "Every agent task" forces ask for Muse and Instinct.
 * Money actions ask in every mode (D-075); pass the user's message so its
 * words count too.
 */
export function tierFor(step: PlannerStep, prefs: Preferences, table: readonly CapabilitySpec[] = CAPABILITIES, userText = ''): Tier {
  if (moneyGuard(step, userText).money) return 'ask';
  const spec = findCapability(step, table);
  if (!spec) return 'ask';
  let tier = higher(spec.baseTier, tierForEffect(step.effect, spec, step, prefs));
  if (step.needs_user_reason && step.needs_user_reason.trim()) tier = 'ask';
  if (prefs.askBefore === 'every_agent_task' && step.agent !== 'desktop') tier = 'ask';
  // Never-ask mode (D-051): the user turned approvals off. Known capabilities run; unknown ones are still refused.
  if (prefs.askBefore === 'never') tier = 'auto';
  return tier;
}

/** The capability list as the planning prompt shows it. */
export function capabilityPromptLines(table: readonly CapabilitySpec[] = CAPABILITIES): string {
  return table.map((c) => `- agent "${c.agent}", capability "${c.capability}": ${c.description}`).join('\n');
}
