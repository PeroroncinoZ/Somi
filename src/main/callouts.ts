import { detectCallouts, type CalloutTask } from '../shared/callouts';
import type { CalloutShow } from '../shared/ipc';
import type { CalloutEvent, DisplayMode } from '../shared/schemas';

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
}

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
  current: { seq: number; events: CalloutEvent[] } | null = null;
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
    for (const e of fresh) if (e.kind === 'done' && !this.unseenDone.includes(e.taskId)) this.unseenDone.push(e.taskId);

    if (this.opts.displayMode() !== 'hidden') {
      this.current = { seq: ++this.seq, events: fresh.slice(0, 10) };
      this.surface.show({ events: this.current.events });
      this.armDismiss();
    }
    return fresh;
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
  }

  private armDismiss(): void {
    if (this.timer !== null) (this.opts.clearTimer ?? clearTimeout)(this.timer as ReturnType<typeof setTimeout>);
    this.timer = (this.opts.setTimer ?? setTimeout)(() => {
      this.timer = null;
      this.current = null;
      this.surface.hide();
    }, this.opts.dismissAfterMs ?? 8000);
  }
}
