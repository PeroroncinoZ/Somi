/**
 * Settings → Routines (M8 Part 4, D-070): a name, trigger phrases and ordered
 * steps. Saving shows each step's tier and approves exactly those steps; an
 * edited step needs approving again. Write steps aren't offered.
 */
import { useState } from "react";
import type { AppState } from "../../shared/schemas";
import {
  DEFAULT_ROUTINES,
  Routine,
  RoutineStep,
  describeStep,
  isApproved,
  matchRoutine,
  routineMoneyProblem,
  routineStepTier,
  type Routine as RoutineT,
  type RoutineStep as Step,
} from "../../shared/routines";

type Kind =
  | "play_spotify"
  | "open_app"
  | "open_url"
  | "open_private"
  | "instinct"
  | "muse";
interface DraftStep {
  kind: Kind;
  text: string;
  label: string;
}
interface Draft {
  id: string | null;
  name: string;
  enabled: boolean;
  triggers: string;
  steps: DraftStep[];
}

const KINDS: { kind: Kind; label: string; placeholder: string }[] = [
  {
    kind: "play_spotify",
    label: "Play on Spotify",
    placeholder: "Playlist name or Spotify link",
  },
  { kind: "open_app", label: "Open an app", placeholder: "Visual Studio Code" },
  {
    kind: "open_url",
    label: "Open a web page",
    placeholder: "https://canvas.uw.edu",
  },
  {
    kind: "open_private",
    label: "Open a private window",
    placeholder: "Address (optional)",
  },
  {
    kind: "instinct",
    label: "Sera looks up (read-only)",
    placeholder: "What should Sera look up on Ed, Canvas or Gradescope?",
  },
  {
    kind: "muse",
    label: "Seori looks up (read-only)",
    placeholder: "What should Seori look up (calendar, news, web)?",
  },
];

function toStep(d: DraftStep): unknown {
  if (d.kind === "instinct" || d.kind === "muse")
    return {
      agent: d.kind,
      capability: "read",
      instruction: d.text,
      label: d.label.trim() || null,
    };
  return { agent: "desktop", capability: d.kind, target: d.text };
}
function fromStep(s: Step): DraftStep {
  return s.agent === "desktop"
    ? { kind: s.capability, text: s.target, label: "" }
    : { kind: s.agent, text: s.instruction, label: s.label ?? "" };
}
const blank = (): Draft => ({
  id: null,
  name: "",
  enabled: true,
  triggers: "",
  steps: [{ kind: "open_app", text: "", label: "" }],
});
const draftOf = (r: RoutineT): Draft => ({
  id: r.id,
  name: r.name,
  enabled: r.enabled,
  triggers: r.triggers.join("\n"),
  steps: r.steps.map(fromStep),
});
const triggersOf = (d: Draft) =>
  d.triggers
    .split(/\n|,/)
    .map((t) => t.trim())
    .filter(Boolean);

/** Client-side check (the runtime validates again): the parsed routine, or the first problem. */
function check(
  d: Draft,
): { ok: true; steps: Step[] } | { ok: false; error: string } {
  const r = Routine.safeParse({
    id: d.id ?? "rt_new",
    name: d.name,
    enabled: d.enabled,
    triggers: triggersOf(d),
    steps: d.steps.map(toStep),
    approval: null,
  });
  if (r.success) {
    const money = routineMoneyProblem(r.data.steps);
    return money ? { ok: false, error: money } : { ok: true, steps: r.data.steps };
  }
  return {
        ok: false,
        error: r.error.issues[0]?.message ?? "Not a valid routine.",
      };
}

export function RoutinesSection({ state }: { state: AppState }) {
  const prefs = state.snapshot?.preferences;
  const settings = prefs?.routines ?? DEFAULT_ROUTINES;
  const askBefore = prefs?.askBefore ?? "important";
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tryText, setTryText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function send(
    op: Parameters<typeof window.somi.updateRoutines>[0],
  ): Promise<boolean> {
    setMsg(null);
    const res = await window.somi.updateRoutines(op);
    if (!res.ok) setMsg(res.error);
    return res.ok;
  }
  async function save() {
    if (!draft) return;
    const c = check(draft);
    if (!c.ok) return setMsg(c.error);
    const ok = await send({
      op: "save",
      approve: true,
      draft: {
        id: draft.id,
        name: draft.name,
        enabled: draft.enabled,
        triggers: triggersOf(draft),
        steps: draft.steps.map(toStep),
      },
    });
    if (ok) setDraft(null);
  }
  async function run(id: string) {
    setMsg(null);
    const res = await window.somi.runRoutine(id);
    if (!res.ok) setMsg(res.error);
  }
  const setStep = (i: number, patch: Partial<DraftStep>) =>
    draft &&
    setDraft({
      ...draft,
      steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    });
  const move = (i: number, by: number) => {
    if (!draft) return;
    const steps = [...draft.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(Math.max(0, Math.min(steps.length, i + by)), 0, s!);
    setDraft({ ...draft, steps });
  };

  const verdict = tryText.trim()
    ? matchRoutine(tryText, settings.items, { includeDisabled: true })
    : null;
  const checked = draft ? check(draft) : null;

  return (
    <section data-testid="routines-settings">
      <h2>Routines</h2>
      <p className="muted">
        Say a trigger phrase (typed, push-to-talk or &quot;Hey Somi&quot;) and
        Somi runs the steps right away, with no planning call. A close match
        counts for triggers of three or more words (up to two typos).
        Sera&apos;s requests share one row and Seori&apos;s share another, so
        each gets one doorbell, and Somi replies once when both are back. Steps
        only open things or look things up: routines can&apos;t post, send or
        change anything.
      </p>
      <div className="field">
        <label htmlFor="routine-deadline">
          Reply with what&apos;s back after
        </label>
        <select
          id="routine-deadline"
          data-testid="routine-deadline"
          value={settings.deadlineMinutes}
          onChange={(e) =>
            void send({ op: "deadline", minutes: Number(e.target.value) })
          }
        >
          {[5, 10, 15, 30, 60].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
        <p className="muted">
          A late answer still arrives as a follow-up. Somi never adds a row
          twice.
        </p>
      </div>

      <ul className="connections routines">
        {settings.items.map((r) => {
          const approved = isApproved(r);
          return (
            <li key={r.id} data-testid="routine-item">
              <div className="conn-head">
                <strong>{r.name}</strong>
                <span
                  data-testid="routine-status"
                  className={`badge badge-mode-${approved ? "live" : "unconfigured"}`}
                >
                  {!approved
                    ? r.approval
                      ? "changed: approve again"
                      : "not approved"
                    : r.enabled
                      ? "on"
                      : "off"}
                </span>
              </div>
              <div className="muted">
                Say: {r.triggers.map((t) => `"${t}"`).join(" or ")}
              </div>
              <ol className="muted routine-steps">
                {r.steps.map((s, i) => (
                  <li key={i}>{describeStep(s)}</li>
                ))}
              </ol>
              <div className="row">
                <label className="check">
                  <input
                    type="checkbox"
                    data-testid="routine-enable"
                    checked={r.enabled}
                    onChange={(e) =>
                      void send({
                        op: "enable",
                        id: r.id,
                        enabled: e.target.checked,
                      })
                    }
                  />{" "}
                  On
                </label>
                <button
                  data-testid="routine-edit"
                  onClick={() => setDraft(draftOf(r))}
                >
                  Edit
                </button>
                <button
                  data-testid="routine-run"
                  onClick={() => void run(r.id)}
                  disabled={!approved}
                  title={
                    approved
                      ? "Run it now"
                      : "Save it first to approve its steps"
                  }
                >
                  Run now
                </button>
                {confirmDelete === r.id ? (
                  <button
                    data-testid="routine-delete-confirm"
                    onClick={() =>
                      void send({ op: "delete", id: r.id }).then(() =>
                        setConfirmDelete(null),
                      )
                    }
                  >
                    Delete &quot;{r.name}&quot;
                  </button>
                ) : (
                  <button
                    className="link small"
                    data-testid="routine-delete"
                    onClick={() => setConfirmDelete(r.id)}
                  >
                    Delete
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!draft && (
        <button data-testid="routine-new" onClick={() => setDraft(blank())}>
          New routine
        </button>
      )}

      {draft && (
        <div className="routine-editor" data-testid="routine-editor">
          <div className="field">
            <label htmlFor="routine-name">Name</label>
            <input
              id="routine-name"
              data-testid="routine-name"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Morning catch-up"
            />
          </div>
          <div className="field">
            <label htmlFor="routine-triggers">
              Trigger phrases (one per line)
            </label>
            <textarea
              id="routine-triggers"
              data-testid="routine-triggers"
              rows={2}
              value={draft.triggers}
              onChange={(e) => setDraft({ ...draft, triggers: e.target.value })}
              placeholder="update me on today"
            />
          </div>
          <p className="muted">Steps, in order:</p>
          {draft.steps.map((s, i) => {
            const meta = KINDS.find((k) => k.kind === s.kind)!;
            const parsed = RoutineStep.safeParse(toStep(s));
            const tier = parsed.success
              ? routineStepTier(parsed.data, askBefore)
              : null;
            return (
              <div
                key={i}
                className="routine-step row"
                data-testid="routine-step"
              >
                <select
                  aria-label={`Step ${i + 1} type`}
                  data-testid="routine-step-kind"
                  value={s.kind}
                  onChange={(e) => setStep(i, { kind: e.target.value as Kind })}
                >
                  {KINDS.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {k.label}
                    </option>
                  ))}
                </select>
                {(s.kind === "instinct" || s.kind === "muse") && (
                  <input
                    aria-label={`Step ${i + 1} section label`}
                    data-testid="routine-step-label"
                    className="routine-label"
                    value={s.label}
                    onChange={(e) => setStep(i, { label: e.target.value })}
                    placeholder="Label (e.g. Canvas)"
                  />
                )}
                <input
                  aria-label={`Step ${i + 1}`}
                  data-testid="routine-step-text"
                  value={s.text}
                  onChange={(e) => setStep(i, { text: e.target.value })}
                  placeholder={meta.placeholder}
                />
                <span className="muted" data-testid="routine-tier">
                  {tier === null
                    ? "—"
                    : tier === "auto"
                      ? "tier: auto (runs without asking)"
                      : "tier: ask (saving approves it for this routine)"}
                </span>
                <button
                  className="link small"
                  aria-label={`Move step ${i + 1} up`}
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                >
                  ↑
                </button>
                <button
                  className="link small"
                  aria-label={`Move step ${i + 1} down`}
                  onClick={() => move(i, 1)}
                  disabled={i === draft.steps.length - 1}
                >
                  ↓
                </button>
                <button
                  className="link small"
                  aria-label={`Remove step ${i + 1}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      steps: draft.steps.filter((_, j) => j !== i),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            );
          })}
          <div className="row">
            <button
              data-testid="routine-add-step"
              onClick={() =>
                setDraft({
                  ...draft,
                  steps: [
                    ...draft.steps,
                    { kind: "open_app", text: "", label: "" },
                  ],
                })
              }
              disabled={draft.steps.length >= 8}
            >
              Add step
            </button>
          </div>
          {checked?.ok && (
            <p className="muted" data-testid="routine-approval-summary">
              Saving approves exactly these {checked.steps.length} steps. Change
              a step later and the routine won&apos;t run until you save it
              again.
            </p>
          )}
          <div className="row">
            <button
              className="primary"
              data-testid="routine-save"
              onClick={() => void save()}
              disabled={!checked?.ok}
            >
              Save and approve these steps
            </button>
            <button
              data-testid="routine-cancel-edit"
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
          {checked && !checked.ok && (
            <p className="muted" data-testid="routine-problem">
              {checked.error}
            </p>
          )}
        </div>
      )}

      <div className="field">
        <label htmlFor="routine-try">Try a phrase</label>
        <input
          id="routine-try"
          data-testid="routine-try"
          value={tryText}
          onChange={(e) => setTryText(e.target.value)}
          placeholder="update me on today"
        />
        {tryText.trim() && (
          <p className="muted" data-testid="routine-verdict">
            {verdict
              ? `→ "${verdict.routine.name}"${verdict.distance ? ` (close match, ${verdict.distance} edit${verdict.distance === 1 ? "" : "s"} from "${verdict.trigger}")` : " (exact)"}${
                  verdict.routine.enabled
                    ? isApproved(verdict.routine)
                      ? ""
                      : " — but it needs approving first"
                    : " — but it is off"
                }`
              : "No routine matches: Somi plans it as usual."}
          </p>
        )}
      </div>
      {msg && (
        <div className="alert warn" data-testid="routine-error">
          {msg}
        </div>
      )}
    </section>
  );
}
