/**
 * Focus guard monitor (M9, D-074), main process. Runs only while a rule or a
 * focus session is on. Every 5 s (every 1 s while the blocking screen is up):
 *   1. the frontmost app, from /usr/bin/lsappinfo (no Accessibility permission);
 *   2. if it's a supported browser, its active tab's URL, with that browser's
 *      fixed AppleScript (execFile, no shell, nothing spliced into the script);
 *   3. idle > 60 s, a locked screen or sleep → nothing is counted.
 * The runtime decides what that means; this class does what it says.
 */
import { FOCUS_BROWSERS, matchesSite, type BlockView, type FocusAllow, type FocusDirective, type FocusObservation, type FocusOpResult } from '../../shared/focus';
import { BROWSER_SCRIPTS, isAutomationDenied, osascriptArgs, parseTabRead, type TabRead } from './browsers';

export interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type Bounds = { x: number; y: number; width: number; height: number };
export type PermissionState = 'unknown' | 'ok' | 'denied' | 'error';

export interface FocusMonitorDeps {
  /** execFile with fixed arguments and a timeout (no shell). */
  exec(file: string, args: string[], timeoutMs: number): Promise<ExecResult>;
  /** Electron powerMonitor.getSystemIdleState(60). */
  idleState(): 'active' | 'idle' | 'locked' | 'unknown';
  /** Main's own pid: Somi in front with its blocking screen focused (typing a reason) keeps the current state. */
  ownPid: number;
  hidden(): boolean;
  observe(obs: FocusObservation): Promise<FocusDirective | null>;
  allow(req: FocusAllow): Promise<FocusOpResult>;
  bubble(text: string): void;
  speak(text: string): void;
  showBlock(view: BlockView, bounds: Bounds | null): void;
  hideBlock(): void;
  /** The blocking screen has keyboard focus (the user is typing a reason). */
  blockFocused(): boolean;
  onStatus(): void;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export const TICK_MS = 5000;
export const FAST_TICK_MS = 1000;
/** After macOS refuses Automation for a browser, ask again this rarely (it doesn't re-prompt; this just notices a change in System Settings). */
export const DENIED_RETRY_MS = 60_000;
const LSAPPINFO = '/usr/bin/lsappinfo';
const OSASCRIPT = '/usr/bin/osascript';
const SCRIPT_TIMEOUT_MS = 4000;

export interface FocusMonitorStatus {
  polling: boolean;
  browsers: Record<string, PermissionState>;
  /** Average milliseconds per tick (frontmost check + URL read), for Settings. */
  tickMs: number | null;
  note: string | null;
}

export class FocusMonitor {
  private timer: unknown = null;
  private active = false;
  private busy = false;
  private asleep = false;
  private perms = new Map<string, { state: PermissionState; at: number }>();
  private block: { view: BlockView; bundleId: string } | null = null;
  private tickTimes: number[] = [];
  note: string | null = null;

  constructor(private readonly deps: FocusMonitorDeps) {}

  get status(): FocusMonitorStatus {
    const avg = this.tickTimes.length ? Math.round(this.tickTimes.reduce((a, b) => a + b, 0) / this.tickTimes.length) : null;
    return {
      polling: this.active,
      browsers: Object.fromEntries(FOCUS_BROWSERS.filter((b) => b.supported).map((b) => [b.bundleId, this.perms.get(b.bundleId)?.state ?? 'unknown'])),
      tickMs: avg,
      note: this.note,
    };
  }

  get currentBlock(): BlockView | null {
    return this.block?.view ?? null;
  }

  /** Called with every runtime snapshot: poll only while a rule or session is on. */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    if (active) this.schedule(0);
    else {
      if (this.timer !== null) this.deps.clearTimer(this.timer);
      this.timer = null;
      this.hide();
    }
    this.deps.onStatus();
  }

  /** powerMonitor suspend/resume and lock/unlock. */
  setSystem(event: 'suspend' | 'resume' | 'lock-screen' | 'unlock-screen'): void {
    this.asleep = event === 'suspend' || event === 'lock-screen';
    if (this.asleep) this.hide();
  }

  private schedule(ms: number): void {
    if (!this.active) return;
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      void this.tick().finally(() => this.schedule(this.block ? FAST_TICK_MS : TICK_MS));
    }, ms);
  }

  /** Re-check now (after a button press), keeping the regular rhythm afterwards. */
  nudge(): void {
    if (this.active) this.schedule(0);
  }

  async frontmost(): Promise<{ bundleId: string | null; pid: number | null }> {
    const front = await this.deps.exec(LSAPPINFO, ['front'], 2000);
    const asn = /ASN:0x[0-9a-f]+-0x[0-9a-f]+:?/i.exec(front.stdout)?.[0];
    if (!asn) return { bundleId: null, pid: null };
    const info = await this.deps.exec(LSAPPINFO, ['info', '-only', 'bundleid', '-only', 'pid', asn], 2000);
    const bundleId = /"CFBundleIdentifier"="([^"]+)"/.exec(info.stdout)?.[1] ?? null;
    const pid = Number(/"pid"=(\d+)/.exec(info.stdout)?.[1] ?? NaN);
    return { bundleId, pid: Number.isFinite(pid) ? pid : null };
  }

  /** Reads the browser's active tab. Records the Automation permission state per browser. */
  async readTab(bundleId: string): Promise<TabRead | null> {
    const scripts = BROWSER_SCRIPTS[bundleId];
    if (!scripts) return null;
    const prev = this.perms.get(bundleId);
    if (prev?.state === 'denied' && this.deps.now() - prev.at < DENIED_RETRY_MS) return null;
    const res = await this.deps.exec(OSASCRIPT, osascriptArgs(scripts.read), SCRIPT_TIMEOUT_MS);
    const name = FOCUS_BROWSERS.find((b) => b.bundleId === bundleId)?.name ?? 'the browser';
    if (res.exitCode !== 0) {
      const denied = isAutomationDenied(res.stderr);
      this.setPerm(bundleId, denied ? 'denied' : 'error');
      if (denied) this.note = `macOS didn't let Somi read ${name}'s tab. Allow it in System Settings → Privacy & Security → Automation → Somi → ${name}. Everything else keeps working.`;
      return null;
    }
    this.setPerm(bundleId, 'ok');
    if (this.note?.includes(name)) this.note = null;
    return parseTabRead(res.stdout);
  }

  private setPerm(bundleId: string, state: PermissionState): void {
    const prev = this.perms.get(bundleId)?.state;
    this.perms.set(bundleId, { state, at: this.deps.now() });
    if (prev !== state) this.deps.onStatus();
  }

  async tick(): Promise<void> {
    if (this.busy || !this.active) return;
    this.busy = true;
    const started = this.deps.now();
    try {
      const front = await this.frontmost();
      // Typing a "for school" reason puts Somi in front: keep things as they are until that's done.
      if (front.pid === this.deps.ownPid && this.deps.blockFocused()) return;
      const read = front.bundleId && BROWSER_SCRIPTS[front.bundleId] ? await this.readTab(front.bundleId) : null;
      const state = this.deps.idleState();
      const obs: FocusObservation = {
        url: read?.url ?? null,
        private: read?.private ?? false,
        idle: this.asleep || state === 'idle' || state === 'locked',
        hidden: this.deps.hidden(),
      };
      const directive = await this.deps.observe(obs);
      if (!directive) return;
      if (directive.bubble) this.deps.bubble(directive.bubble);
      if (directive.speak) this.deps.speak(directive.speak);
      if (directive.block && front.bundleId) {
        this.block = { view: directive.block, bundleId: front.bundleId };
        this.deps.showBlock(directive.block, read?.bounds ?? null);
      } else this.hide();
    } catch {
      // A failed check is skipped; the next tick tries again.
    } finally {
      this.busy = false;
      this.tickTimes = [...this.tickTimes.slice(-19), this.deps.now() - started];
    }
  }

  private hide(): void {
    if (!this.block) return;
    this.block = null;
    this.deps.hideBlock();
  }

  /**
   * Close tab: re-reads the URL and closes the tab only if it's still on the
   * blocked site, and (in the script) only if its URL hasn't changed since.
   */
  async closeTab(): Promise<{ ok: boolean; message: string }> {
    const block = this.block;
    if (!block) return { ok: false, message: 'Nothing is blocked right now.' };
    const scripts = BROWSER_SCRIPTS[block.bundleId];
    if (!scripts) return { ok: false, message: "Somi can't close tabs in this browser." };
    const front = await this.frontmost();
    if (front.bundleId !== block.bundleId) return { ok: false, message: 'The browser is no longer in front, so I left it alone.' };
    const read = await this.readTab(block.bundleId);
    if (!read || !matchesSite(read.url, block.view.site)) {
      this.nudge();
      return { ok: false, message: 'That tab already moved on, so I left it open.' };
    }
    const res = await this.deps.exec(OSASCRIPT, osascriptArgs(scripts.close, [read.url]), SCRIPT_TIMEOUT_MS);
    this.nudge();
    if (res.exitCode === 0 && res.stdout.trim() === 'closed') return { ok: true, message: `Closed ${block.view.label}.` };
    if (res.exitCode === 0) return { ok: false, message: 'The tab changed just now, so I left it open.' };
    if (isAutomationDenied(res.stderr)) return { ok: false, message: 'macOS didn\'t let Somi close the tab (System Settings → Privacy & Security → Automation).' };
    return { ok: false, message: "I couldn't close the tab." };
  }

  async snooze(): Promise<FocusOpResult> {
    const block = this.block;
    if (!block) return { ok: false, error: 'Nothing is blocked right now.' };
    const res = await this.deps.allow({ kind: 'snooze', site: block.view.site });
    if (res.ok) this.hide();
    this.nudge();
    return res;
  }

  async school(reason: string): Promise<FocusOpResult> {
    const block = this.block;
    if (!block) return { ok: false, error: 'Nothing is blocked right now.' };
    const res = await this.deps.allow({ kind: 'school', site: block.view.site, reason });
    if (res.ok) this.hide();
    this.nudge();
    return res;
  }
}
