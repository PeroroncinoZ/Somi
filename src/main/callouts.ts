import { detectCallouts, type CalloutTask } from '../shared/callouts';
import type { CalloutShow } from '../shared/ipc';
import type { CalloutEvent, DisplayMode } from '../shared/schemas';
import type { HeadsUpView } from '../shared/heads-up';

export interface CalloutSurface {
  /** Shows the banner without taking focus. */
  show(payload: CalloutShow): void;
  hide(): void;
}

export interface CalloutOptions {
  now: () => string;
  displayMode: () => DisplayMode;
  /** How long a banner stays up. This only hides the banner; it never stands in for task progress. */
  dismissAfterMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** How long Somi keeps its "done" face for a finished task the user hasn't opened (D-064). */
  unseenDoneMs?: number;
  /** Called when state changed on a timer (a "done" face expired), so main republishes. */
  onChange?: () => void;
}

export const UNSEEN_DONE_MS = 10_000;

const MAX_NOTICES = 5;

/**
 * Turns runtime snapshots into callouts: each real event (task done, needs
 * you, Duo wait, failed) is announced once, when it happens. Hidden mode
 * shows no banner. Events are also kept as chat notices (keyboard access)
 * until opened or dismissed.
 */
export class CalloutController {
  private prev: CalloutTask[] | null = null;
  private timer: unknown = null;
  notices: CalloutEvent[] = [];
  /** The banner currently shown (part of app state, so a late-loading window still renders it). */
  current: { seq: number; events: CalloutEvent[]; headsUp?: HeadsUpView; nag?: { text: string } } | null = null;
  /** Sera heads-ups waiting for the bubble (D-052): shown one at a time, never stacked. */
  private headsUpQueue: HeadsUpView[] = [];
  private headsUpShown = new Set<string>();
  private sessionStart: number | null = null;
  private seq = 0;
  unseenDone: string[] = [];

  constructor(
    private readonly surface: CalloutSurface,
    private readonly opts: CalloutOptions,
  ) {}

  /** Returns the events announced by this snapshot (empty for none). */
  onSnapshot(tasks: ReadonlyArray<CalloutTask>): CalloutEvent[] {
    // Transition-based: a republished, unchanged snapshot yields nothing, so each event shows once.
    const fresh = detectCallouts(this.prev, tasks, this.opts.now());
    this.prev = tasks.map((t) => ({ ...t, steps: t.steps.map((s) => ({ ...s })) }));
    const present = new Set(tasks.map((t) => t.id));
    this.notices = this.notices.filter((n) => present.has(n.taskId));
    this.unseenDone = this.unseenDone.filter((id) => present.has(id) && tasks.some((t) => t.id === id && t.status === 'succeeded'));
    if (fresh.length === 0) return [];

    const newestFirst = [...fresh].reverse();
    this.notices = [...newestFirst, ...this.notices.filter((n) => !fresh.some((f) => f.taskId === n.taskId))].slice(0, MAX_NOTICES);
    for (const e of fresh) if (e.kind === 'done' && !this.unseenDone.includes(e.taskId)) this.markUnseen(e.taskId);

    if (this.opts.displayMode() !== 'hidden') {
      this.current = { seq: ++this.seq, events: fresh.slice(0, 10) };
      this.surface.show({ events: this.current.events });
      this.armDismiss();
    }
    return fresh;
  }

  /**
   * New Sera heads-ups from a snapshot. Only rows the runtime marked for a
   * bubble and first saw during this session are queued (no backlog after a
   * relaunch). Hidden mode queues nothing; the rows stay listed in chat and on
   * the agents board.
   */
  onHeadsUps(list: ReadonlyArray<HeadsUpView>): void {
    this.sessionStart ??= Date.parse(this.opts.now());
    const oldestFirst = [...list].reverse();
    for (const h of oldestFirst) {
      if (!h.bubble || this.headsUpShown.has(h.id) || Date.parse(h.seenAt) < this.sessionStart - 1000) continue;
      this.headsUpShown.add(h.id);
      if (this.opts.displayMode() !== 'hidden') this.headsUpQueue.push(h);
    }
    this.pumpHeadsUps();
  }

  private pumpHeadsUps(): void {
    if (this.opts.displayMode() === 'hidden') this.headsUpQueue = [];
    if (this.current !== null) return;
    const next = this.headsUpQueue.shift();
    if (!next) return;
    this.current = { seq: ++this.seq, events: [], headsUp: next };
    this.surface.show({ events: [] });
    this.armDismiss();
  }

  /**
   * Somi's focus-guard line (D-074): shown at once, replacing whatever bubble
   * is up (a queued heads-up still follows). Hidden mode shows nothing.
   */
  nag(text: string, ms = 9000): void {
    if (this.opts.displayMode() === 'hidden') return;
    this.current = { seq: ++this.seq, events: [], nag: { text } };
    this.surface.show({ events: [] });
    this.armDismiss(ms);
  }

  /** The user opened a task (callout click or chat notice). */
  open(taskId: string): void {
    this.notices = this.notices.filter((n) => n.taskId !== taskId);
    this.unseenDone = this.unseenDone.filter((id) => id !== taskId);
    this.hide();
  }

  /** Dismiss the banner, and the notice with this id if given. */
  dismiss(id: string | null): void {
    if (id) this.notices = this.notices.filter((n) => n.id !== id);
    this.hide();
  }

  /** The chat window came forward: done tasks count as seen. */
  chatOpened(): boolean {
    if (this.unseenDone.length === 0) return false;
    this.unseenDone = [];
    return true;
  }

  hide(): void {
    if (this.timer !== null) (this.opts.clearTimer ?? clearTimeout)(this.timer as ReturnType<typeof setTimeout>);
    this.timer = null;
    this.current = null;
    this.surface.hide();
    this.pumpHeadsUps();
  }

  /**
   * Somi shows its "done" face for a finished task, then goes back to its calm
   * form after unseenDoneMs even if the task wasn't opened (user request,
   * D-064). The task's chat notice stays until opened or dismissed.
   */
  private markUnseen(taskId: string): void {
    this.unseenDone.push(taskId);
    (this.opts.setTimer ?? setTimeout)(() => {
      if (!this.unseenDone.includes(taskId)) return;
      this.unseenDone = this.unseenDone.filter((id) => id !== taskId);
      this.opts.onChange?.();
    }, this.opts.unseenDoneMs ?? UNSEEN_DONE_MS);
  }

  private armDismiss(ms?: number): void {
    if (this.timer !== null) (this.opts.clearTimer ?? clearTimeout)(this.timer as ReturnType<typeof setTimeout>);
    this.timer = (this.opts.setTimer ?? setTimeout)(() => {
      this.timer = null;
      this.current = null;
      this.surface.hide();
      this.pumpHeadsUps(); // the next queued heads-up, one at a time
    }, ms ?? this.opts.dismissAfterMs ?? 8000);
  }
}
