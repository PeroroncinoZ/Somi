/**
 * Standing watch on the Heads-ups tab (D-052). Not a task: it reads the tab
 * through the Google broker every 60 s in live mode, records each new row
 * (by content hash) and marks recent ones for a bubble. It never writes to
 * the sheet and never creates tasks, steps, grants or model calls.
 */
import { a1, SheetsGetValue, type GoogleOpResult } from '../shared/muse';
import { headsUpHeaderProblems, type HeadsUpWatchStatus } from '../shared/heads-up';
import type { GoogleBridge } from '../adapters/muse-bridge';
import type { Preferences } from '../shared/schemas';
import { transaction, type Db } from '../storage/database';
import type { Clock } from './clock';
import { cleanHeadsUpRow } from './heads-up-rows';
import type { Repository } from './repository';

export const HEADS_UP_POLL_MS = 60_000;
/** A row whose time can't be read gets a bubble only if Somi was watching continuously (last good check this recent). */
export const CONTINUOUS_MS = 5 * 60_000;
export const RECENT_MS = 24 * 3600_000;
const CONFIG_RECHECK_MS = 5_000;
const BACKOFF_START_MS = 120_000;
const BACKOFF_MAX_MS = 15 * 60_000;

export const DEMO_HEADS_UP = {
  hash: 'demo-heads-up-0001',
  time: '(demo)',
  title: 'DEMO: DEMO 101 quiz moved to Friday',
  details: 'Fixture heads-up: the DEMO 101 quiz moves to Friday at 10:30 AM. Nothing real was read.',
  source: 'https://example.edu/demo-101/announcements/3',
};

export interface HeadsUpWatcherOptions {
  db: Db;
  repo: Repository;
  google: GoogleBridge;
  clock: Clock;
  mode: 'demo' | 'live';
  prefs: () => Preferences;
  onChange?: () => void;
  /** false in tests: nothing runs until checkNow(). */
  autoSchedule?: boolean;
}

export class HeadsUpWatcher {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private failures = 0;
  private lastGoodAt: number | null = null;
  /** sheet|tab whose header was wrong: no polling until the settings change. */
  private headerBadFor: string | null = null;
  private state: HeadsUpWatchStatus = { state: 'off', message: null, lastCheckAt: null, nextCheckAt: null };

  constructor(private readonly opts: HeadsUpWatcherOptions) {}

  get status(): HeadsUpWatchStatus {
    return this.state;
  }

  /** Starts watching; after a relaunch the first check runs at once (missed checks are not replayed). */
  start(): void {
    this.running = true;
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (!this.running || this.opts.autoSchedule === false) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.checkNow(), ms);
  }

  private setState(next: HeadsUpWatchStatus): void {
    const changed = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next;
    if (changed) this.opts.onChange?.();
  }

  /** One check. Returns how many new heads-ups were recorded. */
  async checkNow(): Promise<number> {
    const prefs = this.opts.prefs();
    const settings = prefs.headsUps;
    const now = this.opts.clock.now();
    const iso = now.toISOString();
    if (!settings.enabled) {
      this.setState({ state: 'off', message: null, lastCheckAt: this.state.lastCheckAt, nextCheckAt: null });
      this.schedule(CONFIG_RECHECK_MS); // no network: only re-reads the setting
      return 0;
    }
    if (this.opts.mode === 'demo') return this.demoCheck(iso);

    const sheet = prefs.muse.spreadsheetId;
    if (!sheet) {
      this.setState({ state: 'unconfigured', message: 'Set the task sheet in Settings → Muse bridge.', lastCheckAt: null, nextCheckAt: null });
      this.schedule(CONFIG_RECHECK_MS);
      return 0;
    }
    const configKey = `${sheet}|${settings.tabName}`;
    if (this.headerBadFor === configKey) {
      this.schedule(CONFIG_RECHECK_MS); // header still wrong: wait for a settings change, don't poll
      return 0;
    }

    const res: GoogleOpResult = await this.opts.google.execute({ op: 'sheets.get', spreadsheetId: sheet, range: a1(settings.tabName, 'A:D') });
    const values = res.ok ? SheetsGetValue.safeParse(res.value) : null;
    if (!res.ok || !values?.success) {
      // Quiet backoff: never an alarm, just a status line in Settings.
      this.failures += 1;
      const retryAfter = !res.ok ? (res.retryAfterMs ?? 0) : 0;
      const delay = Math.max(Math.min(BACKOFF_START_MS * 2 ** (this.failures - 1), BACKOFF_MAX_MS), retryAfter);
      const next = new Date(now.getTime() + delay).toISOString();
      const hint = !res.ok && (res.code === 'invalid' || res.code === 'not_found') ? ' If the tab has a different name, use Check tab in Settings.' : '';
      this.setState({ state: 'error', message: `Couldn't read the "${settings.tabName}" tab; trying again later.${hint}`, lastCheckAt: iso, nextCheckAt: next });
      this.schedule(delay);
      return 0;
    }
    const problems = headsUpHeaderProblems(values.data.values[0]);
    if (problems.length > 0) {
      this.headerBadFor = configKey;
      this.setState({ state: 'header', message: `The "${settings.tabName}" tab's header doesn't match: ${problems.join(' ')} Checking is paused until you fix it.`, lastCheckAt: iso, nextCheckAt: null });
      this.schedule(CONFIG_RECHECK_MS);
      return 0;
    }

    const baselineKey = `heads-ups:baseline:${configKey}`;
    const baselined = this.opts.repo.getWatchState<boolean>(baselineKey) === true;
    const continuous = this.lastGoodAt !== null && now.getTime() - this.lastGoodAt <= CONTINUOUS_MS;
    let added = 0;
    transaction(this.opts.db, () => {
      for (const v of values.data.values.slice(1)) {
        const row = cleanHeadsUpRow(v);
        if (!row || this.opts.repo.headsUpSeen(row.hash)) continue;
        // First look after enabling: record the backlog silently. After that, bubble only recent rows.
        const recent = row.timeMs !== null ? Math.abs(now.getTime() - row.timeMs) <= RECENT_MS : continuous;
        this.opts.repo.insertHeadsUp({ ...row, bubble: baselined && recent, demo: false, now: iso });
        added += 1;
      }
      if (!baselined) this.opts.repo.setWatchState(baselineKey, true, iso);
    });
    this.failures = 0;
    this.lastGoodAt = now.getTime();
    this.setState({ state: 'ok', message: null, lastCheckAt: iso, nextCheckAt: new Date(now.getTime() + HEADS_UP_POLL_MS).toISOString() });
    if (added > 0) this.opts.onChange?.();
    this.schedule(HEADS_UP_POLL_MS);
    return added;
  }

  /** Re-check the header after the user changes the tab or fixes it ("Check tab" or saving settings). */
  resetHeader(): void {
    this.headerBadFor = null;
    this.schedule(0);
  }

  private demoCheck(iso: string): number {
    this.setState({ state: 'demo', message: 'Demo mode: a fixture heads-up, nothing read.', lastCheckAt: iso, nextCheckAt: null });
    if (this.opts.repo.headsUpSeen(DEMO_HEADS_UP.hash)) return 0;
    this.opts.repo.insertHeadsUp({ ...DEMO_HEADS_UP, hiddenFields: [], bubble: true, demo: true, now: iso });
    this.opts.onChange?.();
    return 1;
  }
}
