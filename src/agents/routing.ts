/**
 * Deterministic routing after planning (M8 Part 3, D-069). Pure: the model's
 * steps and the user's text in, corrected steps and plain-words notes out.
 * - The table (src/shared/routing.ts) decides a step's construct when the
 *   step's instruction, or else the user's text, points at exactly one.
 *   Desktop steps are judged by the user's text only (their instruction is an
 *   app name or a URL, not a request).
 * - A construct the user named ("ask Sera …") is never overridden.
 * - No match, or several: the model's choice stands.
 * - Same-construct agent steps merge into one request (one sheet row and one
 *   doorbell per construct), with numbered, labelled sub-requests.
 */
import { findCapability } from './capabilities';
import { normalizeUrl } from '../shared/desktop';
import { MAX_INSTRUCTION_LENGTH } from '../shared/muse';
import { redactForModel, type PlannerStep, type StepEffect } from '../shared/model';
import { namedConstruct, singleConstruct, type RouteConstruct, type RoutingRule } from '../shared/routing';

const LABEL: Record<RouteConstruct, string> = { instinct: 'Sera (Instinct)', muse: 'Seori (Muse)', desktop: 'a desktop action' };

export interface RoutedStep {
  step: PlannerStep;
  /** Why the table changed (or kept) it, for the task's activity log. */
  notes: string[];
}

/** "open <app>", "play <playlist>", "incognito/private" → a desktop step read from the text, or null. */
export function desktopStepFromText(text: string): PlannerStep | null {
  const t = text.trim().replace(/[.!?]+$/, '');
  const base = { agent: 'desktop' as const, effect: 'read' as StepEffect, needs_user_reason: null };
  if (/\b(?:incognito|private)\b/i.test(t)) {
    const url = t.split(/\s+/).map((w) => (/[./]/.test(w) ? normalizeUrl(w.replace(/^[(<"']+|[)>"',]+$/g, '')) : null)).find((u) => u !== null) ?? '';
    return { ...base, capability: 'open_private', instruction: `url=${url}; browser=` };
  }
  const play = /\b(?:play|put on)\s+(.+?)(?:\s+(?:on|in)\s+spotify)?(?:\s+please)?$/i.exec(t);
  if (play?.[1]) return { ...base, capability: 'play_spotify', instruction: play[1].trim().slice(0, 200) };
  const open = /\b(?:open|launch)\s+(?:the\s+)?(.+?)(?:\s+app)?$/i.exec(t);
  if (open?.[1]) {
    const target = open[1].trim();
    const url = !/\s/.test(target) && /\./.test(target) ? normalizeUrl(target) : null;
    return url ? { ...base, capability: 'open_url', instruction: url } : { ...base, capability: 'open_app', instruction: target.slice(0, 200) };
  }
  return null;
}

const looksLikeUrl = (s: string) => /^\s*(?:https?:\/\/|www\.)|^\S+\.[a-z]{2,}(?:\/\S*)?\s*$/i.test(s);

/** Applies the table to one step. */
export function routeStep(step: PlannerStep, userText: string, table: readonly RoutingRule[]): RoutedStep {
  // Only a valid step is routed: an unknown capability stays as it is, and the planner refuses it.
  if (!findCapability(step)) return { step, notes: [] };
  // A focus rule names websites the table maps to agents ("block instagram", "limit canvas"); it stays a local rule (D-074).
  if (step.agent === 'desktop' && step.capability === 'focus_rule') return { step, notes: [] };
  const fromStep = step.agent === 'desktop' ? null : singleConstruct(step.instruction, table);
  const hit = fromStep ?? singleConstruct(userText, table);
  if (!hit || hit.construct === step.agent) return { step, notes: [] };
  const why = `the routing table matched "${hit.phrases.slice(0, 3).join('", "')}" in ${fromStep ? "the step's request" : 'your message'}`;
  const named = namedConstruct(userText);
  if (named && named === step.agent) {
    return { step, notes: [`Kept ${LABEL[step.agent]} because you named it, although ${why} (→ ${LABEL[hit.construct]}).`] };
  }
  const changed = (next: PlannerStep): RoutedStep => ({
    step: next,
    notes: [`Routed to ${LABEL[hit.construct]} instead of the model's ${LABEL[step.agent]}: ${why}.`],
  });
  if (hit.construct === 'desktop') {
    const desk = desktopStepFromText(step.instruction) ?? desktopStepFromText(userText);
    if (desk) return changed(desk);
    return { step, notes: [`Kept the model's ${LABEL[step.agent]}: ${why}, but no desktop action could be read from it.`] };
  }
  if (step.agent === 'desktop') {
    // A desktop step the table says belongs to an agent: ask that agent to look (read-only, the safest kind).
    const instruction = looksLikeUrl(step.instruction) || step.instruction.trim().length < 3 ? redactForModel(userText).slice(0, MAX_INSTRUCTION_LENGTH) : step.instruction;
    return changed({ agent: hit.construct, capability: 'read', instruction, effect: 'read', needs_user_reason: null });
  }
  // Sera ⇄ Seori: the same capability on the other construct, if it has it.
  if (!findCapability({ agent: hit.construct, capability: step.capability })) {
    return { step, notes: [`Kept the model's ${LABEL[step.agent]}: ${why}, but ${LABEL[hit.construct]} has no "${step.capability}".`] };
  }
  return changed({ ...step, agent: hit.construct });
}

const EFFECT_RANK: Record<StepEffect, number> = { read: 0, write_own: 1, write_external: 2 };

/**
 * Merges same-construct read/act steps into one request: numbered, labelled
 * sub-requests, the strongest effect, "act" if any part acts. Too long to
 * merge (over the instruction limit) → left separate.
 */
export function mergeByConstruct(routed: readonly RoutedStep[], labels?: readonly (string | null)[]): RoutedStep[] {
  const groups = new Map<PlannerStep['agent'], number[]>();
  routed.forEach((r, i) => {
    const { agent, capability } = r.step;
    if (agent !== 'desktop' && (capability === 'read' || capability === 'act')) groups.set(agent, [...(groups.get(agent) ?? []), i]);
  });
  const mergedAt = new Map<number, RoutedStep>();
  const folded = new Set<number>();
  for (const [agent, idxs] of groups) {
    if (idxs.length < 2) continue;
    const members = idxs.map((i) => routed[i]!);
    const parts = idxs.map((i, n) => `${n + 1}. ${labels?.[i] ? `${labels[i]}: ` : ''}${routed[i]!.step.instruction.trim()}`);
    const instruction = `Please do these ${idxs.length} requests. Answer each under its own numbered heading.\n${parts.join('\n')}`;
    if (instruction.length > MAX_INSTRUCTION_LENGTH) continue;
    const steps = members.map((m) => m.step);
    const effect = steps.reduce<StepEffect>((e, s) => (EFFECT_RANK[s.effect] > EFFECT_RANK[e] ? s.effect : e), 'read');
    const reasons = steps.map((s) => s.needs_user_reason).filter((x): x is string => !!x && x.trim().length > 0);
    mergedAt.set(idxs[0]!, {
      step: { agent, capability: steps.some((s) => s.capability === 'act') ? 'act' : 'read', instruction, effect, needs_user_reason: reasons.length ? reasons.join(' ').slice(0, 300) : null },
      notes: [...members.flatMap((m) => m.notes), `Merged ${idxs.length} requests for ${LABEL[agent]} into one (one row, one doorbell).`],
    });
    idxs.slice(1).forEach((i) => folded.add(i));
  }
  return routed.flatMap((r, i) => (folded.has(i) ? [] : [mergedAt.get(i) ?? r]));
}

/** Routing and merging for a whole plan. */
export function routePlan(steps: readonly PlannerStep[], userText: string, table: readonly RoutingRule[]): RoutedStep[] {
  return mergeByConstruct(steps.map((s) => routeStep(s, userText, table)));
}

/**
 * A reply that asks the user to pick a construct ("Should Sera or Seori do
 * this?", "Which agent should I use?"). Choosing is Somi's job (D-069).
 */
export function asksWhichConstruct(reply: string): boolean {
  const questions = reply.match(/[^.!?\n]*\?/g) ?? [];
  return questions.some((q) => {
    const names = new Set((q.match(/\b(?:sera|seori|instinct|muse)\b/gi) ?? []).map((n) => n.toLowerCase()));
    const offersTwo = names.size >= 2 && /\bor\b/i.test(q);
    const asksWhichAgent = /\b(?:agents?|constructs?)\b/i.test(q) && /\b(?:which|should|want|prefer|like|choose|pick)\b/i.test(q);
    return offersTwo || asksWhichAgent;
  });
}

/** The last resort when the model still asks which construct: Seori looks it up, read-only. */
export function fallbackMuseRead(userText: string): PlannerStep {
  return { agent: 'muse', capability: 'read', instruction: redactForModel(userText).trim().slice(0, MAX_INSTRUCTION_LENGTH), effect: 'read', needs_user_reason: null };
}
