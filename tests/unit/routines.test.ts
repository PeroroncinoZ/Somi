/** Routines (M8 Part 4, D-070): matching, the step schema, and approval hashing. */
import { describe, expect, it } from "vitest";
import { tierFor } from "../../src/agents/capabilities";
import { DEFAULT_PREFERENCES } from "../../src/shared/schemas";
import {
  EXAMPLE_ROUTINES,
  Routine,
  RoutineStep,
  editDistance,
  isApproved,
  matchRoutine,
  mergedInstruction,
  normalizeTrigger,
  routineStepTier,
  stepsHash,
  toPlannerStep,
  triggerDistance,
  type Routine as R,
} from "../../src/shared/routines";
import { mergeByConstruct } from "../../src/agents/routing";

const on = (r: R): R => ({ ...r, enabled: true });
const ROUTINES = EXAMPLE_ROUTINES.map(on);

describe("trigger matching", () => {
  it('matches normalized text exactly: case, punctuation, apostrophes, a leading "hey Somi"', () => {
    expect(normalizeTrigger("  Wake up, Daddy's HOME!! ")).toBe(
      "wake up daddys home",
    );
    for (const said of [
      "wake up daddy's home",
      "Wake up daddys home.",
      "hey Somi, wake up daddy’s home",
      "Somi wake up daddy s home".replace(" s ", "s "),
    ]) {
      expect(matchRoutine(said, ROUTINES)).toMatchObject({
        routine: { id: "rt_wake_up" },
        distance: 0,
      });
    }
  });

  it("allows up to two edits for triggers of three or more words", () => {
    expect(matchRoutine("update me on todya", ROUTINES)).toMatchObject({
      routine: { id: "rt_today" },
      distance: 2,
    });
    expect(matchRoutine("updat me on today", ROUTINES)).toMatchObject({
      routine: { id: "rt_today" },
      distance: 1,
    });
    expect(matchRoutine("wake up daddy home", ROUTINES)).toMatchObject({
      routine: { id: "rt_wake_up" },
      distance: 1,
    });
  });

  it("near misses run nothing: three edits, extra words, a two-word trigger with a typo, or a sentence that merely contains it", () => {
    expect(triggerDistance("update me on td", "update me on today")).toBeNull(); // 3 edits
    expect(matchRoutine("update me on td", ROUTINES)).toBeNull();
    expect(
      matchRoutine("can you update me on today please", ROUTINES),
    ).toBeNull();
    expect(matchRoutine("update me on yesterday", ROUTINES)).toBeNull();
    const short: R = {
      ...ROUTINES[0]!,
      id: "rt_short",
      triggers: ["good morning"],
    };
    expect(triggerDistance("good morning", "good morning")).toBe(0);
    expect(matchRoutine("good mornin", [short])).toBeNull(); // fuzzy only for 3+ words
    expect(matchRoutine("good morning", [short])).not.toBeNull();
  });

  it("a disabled routine never matches from chat", () => {
    expect(matchRoutine("update me on today", EXAMPLE_ROUTINES)).toBeNull();
    expect(
      matchRoutine("update me on today", EXAMPLE_ROUTINES, {
        includeDisabled: true,
      }),
    ).not.toBeNull();
  });

  it("edit distance is the usual Levenshtein, with an early exit", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("kitten", "sitting", 2)).toBe(3); // gave up past 2
    expect(editDistance("", "abc")).toBe(3);
  });
});

describe("routine steps", () => {
  it("only offers desktop steps and read-only Sera/Seori looks: write steps are refused", () => {
    expect(
      RoutineStep.safeParse({
        agent: "muse",
        capability: "act",
        instruction: "Send an email to my TA.",
        label: null,
      }).success,
    ).toBe(false);
    expect(
      RoutineStep.safeParse({
        agent: "instinct",
        capability: "course_date_to_calendar",
        instruction: "course=CSE 311; item=midterm",
        label: null,
      }).success,
    ).toBe(false);
    expect(
      RoutineStep.safeParse({
        agent: "desktop",
        capability: "open_url_in",
        target: "https://x.example",
      }).success,
    ).toBe(false);
    expect(
      RoutineStep.safeParse({
        agent: "desktop",
        capability: "open_url",
        target: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      RoutineStep.safeParse({
        agent: "desktop",
        capability: "open_app",
        target: "",
      }).success,
    ).toBe(false);
    expect(
      RoutineStep.safeParse({
        agent: "desktop",
        capability: "open_private",
        target: "",
      }).success,
    ).toBe(true);
    expect(
      RoutineStep.safeParse({
        agent: "muse",
        capability: "read",
        instruction: "News.",
        label: "<b>",
      }).success,
    ).toBe(false);
  });

  it("refuses a routine whose requests for one construct can't share one row", () => {
    const long = "x".repeat(590);
    const r = {
      ...ROUTINES[1]!,
      steps: [0, 1, 2, 3].map(() => ({
        agent: "muse",
        capability: "read",
        instruction: long,
        label: null,
      })),
    };
    expect(Routine.safeParse(r).success).toBe(false);
  });

  it("turn into the planner’s own steps; same-construct looks merge into one numbered, labelled request", () => {
    const today = EXAMPLE_ROUTINES[1]!;
    const merged = mergeByConstruct(
      today.steps.map((s) => ({ step: toPlannerStep(s), notes: [] })),
      today.steps.map((s) => (s.agent === "desktop" ? null : s.label)),
    );
    expect(merged.map((m) => m.step.agent)).toEqual(["instinct", "muse"]);
    expect(merged[0]!.step).toMatchObject({
      capability: "read",
      effect: "read",
    });
    expect(merged[0]!.step.instruction).toMatch(
      /^Please do these 3 requests\. Answer each under its own numbered heading\.\n1\. Gradescope: .*\n2\. Canvas: .*\n3\. Ed: /,
    );
    const instinctParts = today.steps.flatMap((s) =>
      s.agent === "instinct" ? [s] : [],
    );
    expect(merged[0]!.step.instruction).toBe(mergedInstruction(instinctParts));
    expect(
      toPlannerStep({
        agent: "desktop",
        capability: "open_private",
        target: "reddit.com",
      }).instruction,
    ).toBe("url=https://reddit.com/; browser=");
  });

  it("each step's tier is the planner's tier", () => {
    for (const askBefore of [
      "important",
      "every_agent_task",
      "never",
    ] as const) {
      for (const s of EXAMPLE_ROUTINES.flatMap((r) => r.steps)) {
        expect(routineStepTier(s, askBefore)).toBe(
          tierFor(toPlannerStep(s), { ...DEFAULT_PREFERENCES, askBefore }),
        );
      }
    }
  });
});

describe("approval covers exactly the approved steps", () => {
  const r = ROUTINES[1]!;
  const approved: R = {
    ...r,
    approval: {
      stepsHash: stepsHash(r.steps),
      approvedAt: "2026-12-03T18:00:00.000Z",
    },
  };

  it("a rename or new trigger keeps it; any step edit, reorder, or added step does not", () => {
    expect(isApproved(approved)).toBe(true);
    expect(
      isApproved({
        ...approved,
        name: "Morning",
        triggers: ["catch me up today"],
      }),
    ).toBe(true);
    const edited = approved.steps.map((s, i) =>
      i === 0 && s.agent !== "desktop"
        ? { ...s, instruction: `${s.instruction} Also submit HW7.` }
        : s,
    );
    expect(isApproved({ ...approved, steps: edited })).toBe(false);
    expect(
      isApproved({ ...approved, steps: [...approved.steps].reverse() }),
    ).toBe(false);
    expect(
      isApproved({
        ...approved,
        steps: approved.steps.map((s, i) =>
          i === 3 && s.agent !== "desktop" ? { ...s, label: "Cal" } : s,
        ),
      }),
    ).toBe(false);
    expect(
      isApproved({
        ...approved,
        steps: [
          ...approved.steps,
          { agent: "desktop", capability: "open_app", target: "Notes" },
        ],
      }),
    ).toBe(false);
  });

  it("both examples ship disabled and unapproved", () => {
    expect(EXAMPLE_ROUTINES.map((x) => [x.enabled, x.approval])).toEqual([
      [false, null],
      [false, null],
    ]);
    for (const x of EXAMPLE_ROUTINES)
      expect(Routine.safeParse(x).success).toBe(true);
  });
});

describe("the approval hash", () => {
  it("always has the stored width, so a saved approval is never dropped as corrupt", () => {
    for (let i = 0; i < 300; i++) {
      const h = stepsHash([
        { agent: "desktop", capability: "open_app", target: `App ${i}` },
      ]);
      expect(h).toMatch(/^[0-9a-f]{28}$/);
    }
  });
});
