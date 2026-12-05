/**
 * Routines (M8 Part 4, D-070). A routine is a name, trigger phrases and
 * ordered steps the user set up in Settings → Routines. A chat or voice
 * message that matches a trigger runs the steps with no planner call.
 * - Steps are the planner's own desktop steps (open_app, open_url,
 *   open_private, play_spotify) or a read-only Sera/Seori request with a
 *   fixed instruction. Write steps are not allowed.
 * - Saving approves exactly these steps: the approval stores a hash of them,
 *   so any edit to a step needs a new approval before the routine runs.
 * Renderer-safe: no Node APIs.
 */
import { z } from "zod";
import { normalizeUrl } from "./desktop";
import { MAX_INSTRUCTION_LENGTH } from "./muse";
import { isMoneyCommand } from "./money";

export const ROUTINE_KIND = "routine";
export const ROUTINE_FAN_IN = "routine.fan_in";

export const RoutineDesktopCapability = z.enum([
  "open_app",
  "open_url",
  "open_private",
  "play_spotify",
]);
export type RoutineDesktopCapability = z.infer<typeof RoutineDesktopCapability>;

/** A routine's own label for a sub-request ("Gradescope"): shown as its section heading. */
const Label = z
  .string()
  .trim()
  .max(40)
  .regex(/^[^\n<>]*$/, "Labels are one line, without < or >.")
  .nullable()
  .default(null)
  .transform((s) => (s === "" ? null : s));

export const RoutineStep = z.discriminatedUnion("agent", [
  z
    .object({
      agent: z.literal("desktop"),
      capability: RoutineDesktopCapability,
      /** App name, playlist, or web address (private windows: an address or empty). */
      target: z.string().trim().max(500),
    })
    .strict()
    .superRefine((s, ctx) => {
      if (s.capability === "open_private" && s.target === "") return;
      if (s.target === "")
        ctx.addIssue({
          code: "custom",
          message: "Say which app, playlist or page.",
        });
      else if (
        (s.capability === "open_url" || s.capability === "open_private") &&
        !normalizeUrl(s.target)
      ) {
        ctx.addIssue({
          code: "custom",
          message: `"${s.target.slice(0, 60)}" isn't a web address Somi can open (http or https).`,
        });
      }
    }),
  z
    .object({
      agent: z.literal("instinct"),
      capability: z.literal("read"),
      instruction: z.string().trim().min(3).max(600),
      label: Label,
    })
    .strict(),
  z
    .object({
      agent: z.literal("muse"),
      capability: z.literal("read"),
      instruction: z.string().trim().min(3).max(600),
      label: Label,
    })
    .strict(),
]);
export type RoutineStep = z.infer<typeof RoutineStep>;
export type RoutineStepInput = z.input<typeof RoutineStep>;

export const RoutineTrigger = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .refine(
    (t) => normalizeTrigger(t).length >= 2,
    "A trigger needs at least one word.",
  );

export const RoutineApproval = z
  .object({
    /** Hash of exactly the approved steps (stepsHash). Any edit to a step no longer matches. */
    stepsHash: z.string().regex(/^[0-9a-f]{28}$/),
    approvedAt: z.iso.datetime({ offset: false }),
  })
  .strict();
export type RoutineApproval = z.infer<typeof RoutineApproval>;

export const RoutineId = z.string().regex(/^rt_[a-z0-9_]{2,40}$/);

export const Routine = z
  .object({
    id: RoutineId,
    name: z.string().trim().min(1).max(60),
    enabled: z.boolean(),
    triggers: z.array(RoutineTrigger).min(1).max(8),
    steps: z.array(RoutineStep).min(1).max(8),
    approval: RoutineApproval.nullable(),
  })
  .strict()
  .superRefine((r, ctx) => {
    // One row per construct: its merged request must fit one sheet row.
    for (const agent of ["instinct", "muse"] as const) {
      const parts = r.steps.flatMap((s) => (s.agent === agent ? [s] : []));
      if (
        parts.length > 1 &&
        mergedInstructionLength(parts) > MAX_INSTRUCTION_LENGTH
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["steps"],
          message: `${agent === "instinct" ? "Sera's" : "Seori's"} requests are too long to share one row; shorten them.`,
        });
      }
    }
  });
export type Routine = z.infer<typeof Routine>;

/**
 * Money actions always ask, so a routine can't hold one (D-075). Checked when
 * saving (and when running), not in the stored schema, so a routine saved
 * before this rule still loads and is refused only at run time.
 */
export function routineMoneyProblem(steps: readonly RoutineStep[]): string | null {
  const i = steps.findIndex((s) => s.agent !== "desktop" && isMoneyCommand(s.instruction));
  return i < 0
    ? null
    : `Step ${i + 1} moves or spends money. Money actions always ask, so they can't be in a routine.`;
}

/** What the Settings form sends: everything but the approval, which only the runtime writes. */
export const RoutineDraft = z
  .object({
    id: RoutineId.nullable(),
    name: z.string(),
    enabled: z.boolean(),
    triggers: z.array(z.string()).max(8),
    steps: z.array(z.unknown()).max(8),
  })
  .strict();
export type RoutineDraft = z.infer<typeof RoutineDraft>;

/** Settings → Routines commands (renderer → main → runtime; validated at each hop). */
export const RoutineOp = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("save"),
      draft: RoutineDraft,
      approve: z.boolean(),
    })
    .strict(),
  z
    .object({ op: z.literal("enable"), id: RoutineId, enabled: z.boolean() })
    .strict(),
  z.object({ op: z.literal("delete"), id: RoutineId }).strict(),
  z
    .object({
      op: z.literal("deadline"),
      minutes: z.number().int().min(1).max(120),
    })
    .strict(),
]);
export type RoutineOp = z.infer<typeof RoutineOp>;

export const RoutineSettings = z
  .object({
    items: z.array(Routine).max(30),
    /** After this long, Somi replies with what it has and names who it's still waiting on (a late answer follows up). */
    deadlineMinutes: z.number().int().min(1).max(120),
  })
  .strict();
export type RoutineSettings = z.infer<typeof RoutineSettings>;

/** Both examples start disabled and unapproved: the user edits them, then saves to approve. */
export const EXAMPLE_ROUTINES: Routine[] = [
  {
    id: "rt_wake_up",
    name: "Daddy's home",
    enabled: false,
    triggers: ["wake up daddy's home"],
    steps: [
      { agent: "desktop", capability: "play_spotify", target: "Liked Songs" },
      {
        agent: "desktop",
        capability: "open_app",
        target: "Visual Studio Code",
      },
      {
        agent: "desktop",
        capability: "open_url",
        target: "https://canvas.uw.edu",
      },
      {
        agent: "desktop",
        capability: "open_url",
        target: "https://github.com",
      },
    ],
    approval: null,
  },
  {
    id: "rt_today",
    name: "Update me on today",
    enabled: false,
    triggers: ["update me on today"],
    steps: [
      {
        agent: "instinct",
        capability: "read",
        label: "Gradescope",
        instruction:
          "List what is due on Gradescope in the next 7 days, with due dates, and any new announcements.",
      },
      {
        agent: "instinct",
        capability: "read",
        label: "Canvas",
        instruction:
          "List what is due on Canvas in the next 7 days, with due dates, and any announcements from the last 2 days.",
      },
      {
        agent: "instinct",
        capability: "read",
        label: "Ed",
        instruction:
          "List any Ed announcements or pinned posts from the last 2 days, and any due dates they mention.",
      },
      {
        agent: "muse",
        capability: "read",
        label: "Calendar",
        instruction: "List today's events on my calendar with their times.",
      },
      {
        agent: "muse",
        capability: "read",
        label: "News",
        instruction: "Give me the top 3 news headlines today, one line each.",
      },
    ],
    approval: null,
  },
];

export const DEFAULT_ROUTINES: RoutineSettings = {
  items: EXAMPLE_ROUTINES,
  deadlineMinutes: 10,
};

// ---------------------------------------------------------------------------
// Approval: a hash of exactly the approved steps
// ---------------------------------------------------------------------------

/** Canonical text of the steps, key order fixed, so the same steps always hash the same. */
export function canonicalSteps(steps: readonly RoutineStep[]): string {
  return JSON.stringify(
    steps.map((s) =>
      s.agent === "desktop"
        ? ["desktop", s.capability, s.target]
        : [s.agent, s.capability, s.instruction, s.label ?? null],
    ),
  );
}

/** Non-cryptographic hash (two independent 53-bit lanes, 28 hex digits); detects edits, not attackers. */
export function stepsHash(steps: readonly RoutineStep[]): string {
  const text = canonicalSteps(steps);
  const lane = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 =
      Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
      Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 =
      Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
      Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0))
      .toString(16)
      .padStart(14, "0");
  };
  return lane(1) + lane(2);
}

/** Approved, and the steps are still exactly the approved ones. */
export function isApproved(
  r: Pick<Routine, "steps" | "approval"> & Partial<Routine>,
): boolean {
  return r.approval !== null && r.approval.stepsHash === stepsHash(r.steps);
}

// ---------------------------------------------------------------------------
// Matching: normalized exact, or ≤ 2 edits for triggers of 3+ words
// ---------------------------------------------------------------------------

/** Lowercase words without punctuation or apostrophes ("Wake up, Daddy's home!" → "wake up daddys home"). */
export function normalizeTrigger(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Leading "hey somi" / "somi" said before the request (voice) is not part of it. */
function withoutAddress(normalized: string): string {
  return normalized.replace(/^(?:(?:hey|hi|ok|okay)\s+)?somi\s+/, "");
}

/** Levenshtein distance, giving up (returning max + 1) once it must exceed max. */
export function editDistance(
  a: string,
  b: string,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

export const MAX_TRIGGER_EDITS = 2;
export const FUZZY_MIN_WORDS = 3;

export interface RoutineMatch {
  routine: Routine;
  trigger: string;
  distance: number;
}

/** How a message compares with one trigger: the edit distance, or null for no match. */
export function triggerDistance(
  message: string,
  trigger: string,
): number | null {
  const m = withoutAddress(normalizeTrigger(message));
  const t = normalizeTrigger(trigger);
  if (!t) return null;
  if (m === t) return 0;
  if (t.split(" ").length < FUZZY_MIN_WORDS) return null;
  const d = editDistance(m, t, MAX_TRIGGER_EDITS);
  return d <= MAX_TRIGGER_EDITS ? d : null;
}

/** The enabled routine whose trigger the whole message matches (closest first; ties → first listed). */
export function matchRoutine(
  message: string,
  routines: readonly Routine[],
  opts: { includeDisabled?: boolean } = {},
): RoutineMatch | null {
  let best: RoutineMatch | null = null;
  for (const routine of routines) {
    if (!routine.enabled && !opts.includeDisabled) continue;
    for (const trigger of routine.triggers) {
      const distance = triggerDistance(message, trigger);
      if (distance !== null && (best === null || distance < best.distance))
        best = { routine, trigger, distance };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Steps → the planner's own step shape (same schemas, same executors)
// ---------------------------------------------------------------------------

export interface RoutinePlannerStep {
  agent: "desktop" | "instinct" | "muse";
  capability: string;
  instruction: string;
  effect: "read";
  needs_user_reason: null;
}

export function toPlannerStep(s: RoutineStep): RoutinePlannerStep {
  if (s.agent === "desktop") {
    const instruction =
      s.capability === "open_private"
        ? `url=${s.target ? (normalizeUrl(s.target) ?? "") : ""}; browser=`
        : s.capability === "open_url"
          ? (normalizeUrl(s.target) ?? s.target)
          : s.target;
    return {
      agent: "desktop",
      capability: s.capability,
      instruction,
      effect: "read",
      needs_user_reason: null,
    };
  }
  return {
    agent: s.agent,
    capability: "read",
    instruction: s.instruction,
    effect: "read",
    needs_user_reason: null,
  };
}

/** The merged request one construct gets (same wording as routing's merge, D-069). */
export function mergedInstruction(
  parts: readonly { instruction: string; label: string | null }[],
): string {
  const lines = parts.map(
    (p, n) =>
      `${n + 1}. ${p.label ? `${p.label}: ` : ""}${p.instruction.trim()}`,
  );
  return `Please do these ${parts.length} requests. Answer each under its own numbered heading.\n${lines.join("\n")}`;
}

function mergedInstructionLength(
  parts: readonly { instruction: string; label: string | null }[],
): number {
  return mergedInstruction(parts).length;
}

/** Plain words for one step, for Settings and the approval summary. */
export function describeStep(s: RoutineStep): string {
  if (s.agent === "desktop") {
    if (s.capability === "play_spotify") return `Play "${s.target}" on Spotify`;
    if (s.capability === "open_app") return `Open ${s.target}`;
    if (s.capability === "open_url") return `Open ${s.target}`;
    return s.target
      ? `Open ${s.target} in a private window`
      : "Open a private window";
  }
  return `${s.agent === "instinct" ? "Sera" : "Seori"} looks up${s.label ? ` (${s.label})` : ""}: ${s.instruction}`;
}

/**
 * The tier a step would get from the planner (capabilities.ts tierFor, with
 * effect "read"): desktop steps and read-only looks run on their own unless
 * "Ask before: every agent task" is on. Saving the routine approves them all.
 */
export function routineStepTier(
  s: RoutineStep,
  askBefore: "important" | "every_agent_task" | "never",
): "auto" | "ask" {
  if (s.agent === "desktop" || askBefore !== "every_agent_task") return "auto";
  return "ask";
}
