/**
 * Focus guard (M9, D-074), runtime side. Main reports what's on screen every
 * few seconds (only while a rule is on); this code counts usage, decides the
 * escalation stage and returns what main should do: a bubble, a spoken line,
 * the blocking screen, or nothing. Ordinary code, no model loop. The runtime
 * is the only database writer; no URL, page title or visit time is stored.
 */
import type { Db } from '../storage/database';
import {
  DEFAULT_FOCUS_SETTINGS,
  FocusRule,
  FocusSession,
  FocusSettings,
  MAX_RULES,
  addDays,
  describeRule,
  localParts,
  looseningReason,
  matchesSite,
  normalizeSite,
  scheduleActive,
  sessionActive,
  siteKey,
  siteName,
  type BlockReason,
  type FocusAllow,
  type FocusDirective,
  type FocusObservation,
  type FocusOp,
  type FocusOpResult,
  type FocusSite,
  type FocusView,
} from '../shared/focus';
import { pickLine, validFreshLine, type LineSlots, type LineStage } from '../shared/focus-lines';
import type { Clock } from './clock';

/** Stage 1: this long before a daily limit. */
export const WARN_BEFORE_MS = 5 * 60_000;
/** Stage 3: still on the site this long after stage 2. */
export const BLOCK_AFTER_MS = 30_000;
/** Spoken lines: at most one per this long. */
export const SPEAK_EVERY_MS = 10 * 60_000;
/** Leaving and coming back within this long continues the same episode (no fresh 30 s by flipping tabs). */
export const REENTRY_GRACE_MS = 60_000;
/** A gap longer than this between observations isn't counted (sleep, a stalled tick). */
export const MAX_COUNT_STEP_MS = 10_000;
export const SNOOZE_MS = 5 * 60_000;
export const SCHOOL_MS = 15 * 60_000;
export const KEEP_DAYS = 30;
/** Weekly summary: Sunday from this local minute (18:00). */
export const SUMMARY_FROM_MINUTE = 18 * 60;
const FRESH_LINE_TIMEOUT_MS = 4000;

export interface FocusGuardDeps {
  db: Db;
  clock: Clock;
  timeZone: () => string;
  /** "Blocked <site>" entries (never for private windows). */
  logActivity: (detail: string) => void;
  /** Adds a Somi chat message (the weekly summary). */
  say: (text: string) => void;
  /** "Write fresh lines with Claude": site name, minutes and deadline title only. Null when unavailable. */
  freshLine?: (input: { site: string; minutes: number | null; deadline: string | null }) => Promise<string | null>;
  /** live/demo: the deadline lookup reads course dates for this mode. */
  mode: 'demo' | 'live';
  /** A fresh id (random UUIDs in the app, sequential in tests); "fr_" is added here. */
  newId: () => string;
  random?: () => number;
  onChange?: () => void;
}

interface Episode {
  started: number;
  lastSeen: number;
  blockLine: string | null;
  logged: boolean;
}

interface Hit {
  site: FocusSite;
  reason: BlockReason;
}

const PRIORITY: Record<BlockReason, number> = { session: 0, always: 1, schedule: 2, limit: 3 };
const ok = (message: string): FocusOpResult => ({ ok: true, message });
const refuse = (error: string): FocusOpResult => ({ ok: false, error });

function clean(text: string, max: number): string {
  // Course titles can come from Instinct: no control characters or anything link-like in a spoken line.
  return [...text]
    .map((c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? ' ' : c))
    .join('')
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export class FocusGuard {
  private episodes = new Map<string, Episode>();
  private allowances = new Map<string, number>();
  private warned = new Set<string>();
  private lastObservedAt: number | null = null;
  private lastSpokenAt = -Infinity;
  private lastLine: Partial<Record<LineStage, number>> = {};
  private prunedFor: string | null = null;

  constructor(private readonly deps: FocusGuardDeps) {}

  private now(): Date {
    return this.deps.clock.now();
  }

  private local() {
    return localParts(this.now(), this.deps.timeZone());
  }

  // ------------------------------------------------------------------ storage

  rules(): FocusRule[] {
    const rows = this.deps.db.prepare('SELECT rule_json FROM focus_rules ORDER BY created_at, id').all() as { rule_json: string }[];
    return rows.flatMap((r) => {
      const parsed = FocusRule.safeParse(JSON.parse(r.rule_json));
      return parsed.success ? [parsed.data] : [];
    });
  }

  private getState<T>(key: string, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, fallback: T): T {
    const row = this.deps.db.prepare('SELECT value_json FROM focus_state WHERE key = ?').get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    const parsed = schema.safeParse(JSON.parse(row.value_json));
    return parsed.success ? parsed.data : fallback;
  }

  private setState(key: string, value: unknown): void {
    if (value === null) this.deps.db.prepare('DELETE FROM focus_state WHERE key = ?').run(key);
    else this.deps.db.prepare('INSERT INTO focus_state (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').run(key, JSON.stringify(value));
  }

  settings(): FocusSettings {
    return { ...DEFAULT_FOCUS_SETTINGS, ...this.getState('settings', FocusSettings.partial(), {}) };
  }

  session(): FocusSession | null {
    const s = this.getState<FocusSession | null>('session', FocusSession, null);
    return sessionActive(s, this.now()) ? s : null;
  }

  private saveRule(rule: FocusRule, created: boolean): void {
    const now = this.now().toISOString();
    if (created) this.deps.db.prepare('INSERT INTO focus_rules (id, rule_json, created_at, updated_at) VALUES (?, ?, ?, ?)').run(rule.id, JSON.stringify(rule), now, now);
    else this.deps.db.prepare('UPDATE focus_rules SET rule_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(rule), now, rule.id);
  }

  private usageFor(day: string, site: string): number {
    const row = this.deps.db.prepare('SELECT seconds FROM focus_usage WHERE day = ? AND site = ?').get(day, site) as { seconds: number } | undefined;
    return row?.seconds ?? 0;
  }

  private addUsage(day: string, site: string, seconds: number): void {
    this.deps.db
      .prepare('INSERT INTO focus_usage (day, site, seconds) VALUES (?, ?, ?) ON CONFLICT(day, site) DO UPDATE SET seconds = seconds + excluded.seconds')
      .run(day, site, seconds);
  }

  private unlockCount(day: string, site: string, kind: 'snooze' | 'school'): number {
    return (this.deps.db.prepare('SELECT COUNT(*) AS n FROM focus_unlocks WHERE day = ? AND site = ? AND kind = ?').get(day, site, kind) as { n: number }).n;
  }

  /** Usage and unlock reasons older than 30 days go, once a day. */
  private prune(today: string): void {
    if (this.prunedFor === today) return;
    this.prunedFor = today;
    const cutoff = addDays(today, -KEEP_DAYS);
    this.deps.db.prepare('DELETE FROM focus_usage WHERE day < ?').run(cutoff);
    this.deps.db.prepare('DELETE FROM focus_unlocks WHERE day < ?').run(cutoff);
  }

  // ------------------------------------------------------------------ view

  view(): FocusView {
    const rules = this.rules();
    const session = this.session();
    const today = this.local().day;
    const rows = this.deps.db.prepare('SELECT site, seconds FROM focus_usage WHERE day = ? ORDER BY seconds DESC').all(today) as { site: string; seconds: number }[];
    return { rules, session, settings: this.settings(), today: rows, active: session !== null || rules.some((r) => r.enabled) };
  }

  // ------------------------------------------------------------------ changes

  /** Settings and the planner both come through here: one place applies the session lock. */
  apply(op: FocusOp): FocusOpResult {
    const result = this.decide(op);
    if (result.ok) this.deps.onChange?.();
    return result;
  }

  /** The refusal apply() would give, without changing anything (planning checks before replying). */
  precheck(op: FocusOp): string | null {
    this.deps.db.exec('SAVEPOINT focus_precheck');
    try {
      const result = this.decide(op);
      return result.ok ? null : result.error;
    } finally {
      this.deps.db.exec('ROLLBACK TO focus_precheck; RELEASE focus_precheck');
    }
  }

  private decide(op: FocusOp): FocusOpResult {
    const rules = this.rules();
    const settings = this.settings();
    const session = this.session();
    if (session) {
      const why = looseningReason(op, rules, settings);
      if (why) return refuse(`Your focus session runs until ${this.clockTime(session.endsAt)}, so I can't ${why} until it ends. Rules can only get stricter for now.`);
    }
    return this.applyUnlocked(op, rules, settings, session);
  }

  private applyUnlocked(op: FocusOp, rules: FocusRule[], settings: FocusSettings, session: FocusSession | null): FocusOpResult {
    switch (op.op) {
      case 'add': {
        const site = normalizeSite(op.site);
        if (!site) return refuse(`"${op.site.slice(0, 60)}" isn't a website I can watch. Use a domain like youtube.com or youtube.com/shorts.`);
        if (rules.length >= MAX_RULES) return refuse(`That's ${MAX_RULES} rules already. Remove one first.`);
        const parsed = FocusRule.safeParse({
          id: this.ruleId(rules),
          site,
          kind: op.kind,
          enabled: true,
          limitMin: op.kind === 'daily_limit' ? (op.limitMin ?? null) : null,
          schedule: op.kind === 'schedule' ? (op.schedule ?? null) : null,
        });
        if (!parsed.success) return refuse(op.kind === 'daily_limit' ? 'A daily limit needs a number of minutes.' : op.kind === 'schedule' ? 'A schedule needs days and a time range.' : 'That rule is incomplete.');
        this.saveRule(parsed.data, true);
        return ok(`Added: ${describeRule(parsed.data)}.`);
      }
      case 'update': {
        const rule = rules.find((r) => r.id === op.id);
        if (!rule) return refuse('That rule no longer exists.');
        const next = FocusRule.safeParse({
          ...rule,
          enabled: op.enabled ?? rule.enabled,
          limitMin: rule.kind === 'daily_limit' ? (op.limitMin ?? rule.limitMin) : null,
          schedule: rule.kind === 'schedule' ? (op.schedule ?? rule.schedule) : null,
        });
        if (!next.success) return refuse("That change doesn't fit this kind of rule.");
        this.saveRule(next.data, false);
        return ok(`${next.data.enabled ? 'On' : 'Off'}: ${describeRule(next.data)}.`);
      }
      case 'remove': {
        const rule = rules.find((r) => r.id === op.id);
        if (!rule) return refuse('That rule no longer exists.');
        this.deps.db.prepare('DELETE FROM focus_rules WHERE id = ?').run(rule.id);
        return ok(`Removed: ${describeRule(rule)}.`);
      }
      case 'remove_site': {
        const site = normalizeSite(op.site);
        const matching = site ? rules.filter((r) => siteKey(r.site) === siteKey(site)) : [];
        if (!site || matching.length === 0) return refuse(`There's no rule for ${site ? siteKey(site) : op.site.slice(0, 60)}.`);
        for (const r of matching) this.deps.db.prepare('DELETE FROM focus_rules WHERE id = ?').run(r.id);
        return ok(`Removed ${matching.length === 1 ? 'the rule' : `${matching.length} rules`} for ${siteKey(site)}.`);
      }
      case 'start_session': {
        const given = op.sites.map((s) => ({ raw: s, site: normalizeSite(s) }));
        const bad = given.find((g) => !g.site);
        if (bad) return refuse(`"${bad.raw.slice(0, 60)}" isn't a website I can watch.`);
        let sites = given.map((g) => g.site!);
        if (sites.length === 0) sites = rules.filter((r) => r.enabled).map((r) => r.site);
        if (session) sites = [...session.sites, ...sites];
        const unique = [...new Map(sites.map((s) => [siteKey(s), s])).values()].slice(0, 30);
        if (unique.length === 0) return refuse('Tell me which sites to block for the session, like youtube.com and reddit.com.');
        const ends = this.now().getTime() + op.minutes * 60_000;
        const endsAt = new Date(session ? Math.max(ends, Date.parse(session.endsAt)) : ends).toISOString();
        const next: FocusSession = { sites: unique, startedAt: session?.startedAt ?? this.now().toISOString(), endsAt };
        this.setState('session', next);
        return ok(`${session ? 'Focus session extended' : 'Focus session on'} until ${this.clockTime(endsAt)}: ${unique.map(siteKey).join(', ')} blocked. Rules can only get stricter until then.`);
      }
      case 'end_session': {
        if (!session) return refuse("There's no focus session running.");
        // Only reachable when the lock is off, which it never is while a session runs; kept for completeness.
        this.setState('session', null);
        return ok('Focus session ended.');
      }
      case 'settings': {
        this.setState('settings', { ...settings, ...op.settings });
        return ok('Focus settings saved.');
      }
    }
  }

  private ruleId(rules: readonly FocusRule[]): string {
    const taken = new Set(rules.map((r) => r.id));
    for (;;) {
      const id = `fr_${this.deps.newId().toLowerCase().replace(/[^a-z0-9]/g, '').slice(-32)}`;
      if (!taken.has(id)) return id;
    }
  }

  private clockTime(iso: string): string {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: this.deps.timeZone(), hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
    } catch {
      return iso.slice(11, 16);
    }
  }

  // ------------------------------------------------------------------ the block screen's buttons

  /** "5 more minutes" (capped per site per day) or "I need it for school" (15 minutes, reason kept for the weekly summary). */
  allow(req: FocusAllow): FocusOpResult {
    const today = this.local().day;
    const key = siteKey(req.site);
    if (req.kind === 'snooze') {
      const cap = this.settings().snoozesPerDay;
      if (this.unlockCount(today, key, 'snooze') >= cap) return refuse(cap === 0 ? '"5 more minutes" is turned off.' : `That's all ${cap} of today's "5 more minutes" for ${key}.`);
      this.deps.db.prepare("INSERT INTO focus_unlocks (day, site, kind, reason) VALUES (?, ?, 'snooze', NULL)").run(today, key);
      this.unlock(key, SNOOZE_MS);
      return ok(`Five more minutes of ${key}. I'm counting.`);
    }
    const reason = clean(req.reason, 200);
    if (!reason) return refuse('Tell me what you need it for.');
    this.deps.db.prepare("INSERT INTO focus_unlocks (day, site, kind, reason) VALUES (?, ?, 'school', ?)").run(today, key, reason);
    this.unlock(key, SCHOOL_MS);
    return ok(`${key} is open for 15 minutes. Go get it done.`);
  }

  private unlock(key: string, ms: number): void {
    this.allowances.set(key, this.now().getTime() + ms);
    this.episodes.delete(key);
    this.deps.onChange?.();
  }

  snoozesLeft(site: FocusSite): number {
    return Math.max(0, this.settings().snoozesPerDay - this.unlockCount(this.local().day, siteKey(site), 'snooze'));
  }

  // ------------------------------------------------------------------ observing

  /** What's blocking this URL right now (or warning about it), from the rules and the session. */
  private evaluate(url: string, day: string, weekday: number, minute: number): { hit: Hit | null; warn: { site: FocusSite; minutesLeft: number } | null; sites: FocusSite[] } {
    const now = this.now().getTime();
    const session = this.session();
    const hits: Hit[] = [];
    const sites = new Map<string, FocusSite>();
    let warn: { site: FocusSite; minutesLeft: number } | null = null;
    for (const s of session?.sites ?? []) {
      if (!matchesSite(url, s)) continue;
      sites.set(siteKey(s), s);
      hits.push({ site: s, reason: 'session' });
    }
    for (const rule of this.rules()) {
      if (!rule.enabled || !matchesSite(url, rule.site)) continue;
      const key = siteKey(rule.site);
      sites.set(key, rule.site);
      if (rule.kind === 'always') hits.push({ site: rule.site, reason: 'always' });
      else if (rule.kind === 'schedule' && rule.schedule && scheduleActive(rule.schedule, weekday, minute)) hits.push({ site: rule.site, reason: 'schedule' });
      else if (rule.kind === 'daily_limit' && rule.limitMin !== null) {
        const leftMs = rule.limitMin * 60_000 - this.usageFor(day, key) * 1000;
        if (leftMs <= 0) hits.push({ site: rule.site, reason: 'limit' });
        else if (leftMs <= WARN_BEFORE_MS && (!warn || leftMs / 60_000 < warn.minutesLeft)) warn = { site: rule.site, minutesLeft: Math.max(1, Math.ceil(leftMs / 60_000)) };
      }
    }
    const open = hits.filter((h) => (this.allowances.get(siteKey(h.site)) ?? 0) <= now);
    open.sort((a, b) => PRIORITY[a.reason] - PRIORITY[b.reason]);
    return { hit: open[0] ?? null, warn, sites: [...sites.values()] };
  }

  /**
   * One observation from main → what to do now. Counting happens only while
   * a supported browser is frontmost on a rule's site and the user isn't idle.
   */
  async observe(obs: FocusObservation): Promise<FocusDirective> {
    const nowMs = this.now().getTime();
    const step = this.lastObservedAt === null ? 0 : Math.min(Math.max(nowMs - this.lastObservedAt, 0), MAX_COUNT_STEP_MS);
    this.lastObservedAt = nowMs;
    const { day, weekday, minute } = this.local();
    this.prune(day);
    for (const [k, until] of this.allowances) if (until <= nowMs) this.allowances.delete(k);

    const out: FocusDirective = { bubble: null, speak: null, block: null };
    const summary = obs.idle ? null : this.weeklySummary(day, weekday, minute);
    if (summary && !obs.hidden) out.bubble = summary;

    if (!obs.url) return out;
    const { hit, warn, sites } = this.evaluate(obs.url, day, weekday, minute);
    if (!obs.idle && step > 0) {
      const seconds = Math.round(step / 1000);
      if (seconds > 0) for (const s of sites) this.addUsage(day, siteKey(s), seconds);
      if (seconds > 0 && sites.length) this.deps.onChange?.();
    }
    if (obs.hidden) return out; // Hidden: counted, but Somi says and shows nothing

    if (hit) {
      const key = siteKey(hit.site);
      const ep = this.episodes.get(key);
      const minutes = Math.round(this.usageFor(day, key) / 60);
      if (!ep || nowMs - ep.lastSeen > REENTRY_GRACE_MS) {
        if (obs.idle) return out;
        // Stage 2: a bubble and (rate-limited) a spoken line. Re-entering later starts here too.
        const fresh: Episode = { started: nowMs, lastSeen: nowMs, blockLine: null, logged: false };
        this.episodes.set(key, fresh);
        const line = await this.line('scold', hit.site, minutes);
        out.bubble = line;
        const settings = this.settings();
        if (settings.speakAloud && nowMs - this.lastSpokenAt >= SPEAK_EVERY_MS) {
          out.speak = line;
          this.lastSpokenAt = nowMs;
        }
        if (!obs.private) {
          this.deps.logActivity(`Blocked ${key}`);
          fresh.logged = true;
        }
        return out;
      }
      ep.lastSeen = nowMs;
      if (nowMs - ep.started >= BLOCK_AFTER_MS) {
        ep.blockLine ??= await this.line('block', hit.site, minutes);
        out.block = { site: hit.site, label: key, line: ep.blockLine, reason: hit.reason, snoozesLeft: this.snoozesLeft(hit.site) };
      }
      return out;
    }

    if (warn && !obs.idle) {
      const key = `${day}|${siteKey(warn.site)}`;
      if (!this.warned.has(key)) {
        this.warned.add(key);
        out.bubble = await this.line('warn', warn.site, warn.minutesLeft);
      }
    }
    return out;
  }

  private async line(stage: LineStage, site: FocusSite, minutes: number | null): Promise<string> {
    const next = this.nearestDeadline();
    const deadline = next ? `${next.title} on ${next.day}` : null;
    const slots: LineSlots = { site: siteKey(site), minutes, deadline };
    if (stage !== 'warn' && this.settings().freshLines && this.deps.freshLine) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const fresh = await Promise.race([
        this.deps.freshLine({ site: siteName(site), minutes: minutes && minutes > 0 ? minutes : null, deadline: next?.title ?? null }).catch(() => null),
        new Promise<null>((r) => {
          timer = setTimeout(() => r(null), FRESH_LINE_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      const valid = validFreshLine(fresh);
      if (valid) return valid;
    }
    const pick = pickLine(stage, slots, this.lastLine[stage] ?? null, this.deps.random ?? Math.random);
    this.lastLine[stage] = pick.index;
    return pick.text;
  }

  /**
   * The nearest upcoming course item Somi already knows on this Mac: course
   * dates it validated, or Sera heads-ups with a date. Title and day only.
   */
  nearestDeadline(): { title: string; day: string } | null {
    const today = this.local().day;
    const candidates: { date: string; title: string }[] = [];
    const course = this.deps.db
      .prepare('SELECT course, item, date FROM calendar_workflows WHERE mode = ? AND date >= ? ORDER BY date LIMIT 1')
      .get(this.deps.mode, today) as { course: string; item: string; date: string } | undefined;
    if (course) candidates.push({ date: course.date, title: `${course.course} ${course.item}` });
    const heads = this.deps.db.prepare("SELECT title, time_text FROM heads_ups WHERE demo = ? AND time_text >= ? ORDER BY time_text LIMIT 20").all(this.deps.mode === 'demo' ? 1 : 0, today) as {
      title: string;
      time_text: string;
    }[];
    for (const h of heads) {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(h.time_text);
      if (m && m[1]! >= today) {
        candidates.push({ date: m[1]!, title: h.title });
        break;
      }
    }
    const next = candidates.sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!next) return null;
    const title = clean(next.title, 60);
    return title ? { title, day: this.dayName(next.date, today) } : null;
  }

  private dayName(date: string, today: string): string {
    if (date === today) return 'today';
    if (date === addDays(today, 1)) return 'tomorrow';
    const d = new Date(`${date}T12:00:00Z`);
    const within = date <= addDays(today, 6);
    return new Intl.DateTimeFormat('en-US', within ? { weekday: 'long', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d);
  }

  // ------------------------------------------------------------------ weekly summary

  /**
   * Sunday evening, once: each site's total this week, the change from last
   * week, and the "for school" reasons. Also kept as a chat message.
   */
  private weeklySummary(day: string, weekday: number, minute: number): string | null {
    if (weekday !== 0 || minute < SUMMARY_FROM_MINUTE) return null;
    const sent = this.getState<string | null>('weeklySummaryFor', { safeParse: (v) => (typeof v === 'string' ? { success: true as const, data: v } : { success: false as const }) }, null);
    if (sent === day) return null;
    this.setState('weeklySummaryFor', day);
    const thisStart = addDays(day, -6);
    const lastStart = addDays(day, -13);
    const lastEnd = addDays(day, -7);
    const sum = (from: string, to: string) =>
      new Map(
        (this.deps.db.prepare('SELECT site, SUM(seconds) AS s FROM focus_usage WHERE day >= ? AND day <= ? GROUP BY site').all(from, to) as { site: string; s: number }[]).map((r) => [r.site, r.s]),
      );
    const now = sum(thisStart, day);
    const before = sum(lastStart, lastEnd);
    const reasons = this.deps.db.prepare("SELECT site, reason FROM focus_unlocks WHERE kind = 'school' AND day >= ? AND day <= ? ORDER BY id").all(thisStart, day) as { site: string; reason: string }[];
    if (now.size === 0 && reasons.length === 0) return null;
    const mins = (s: number) => Math.round(s / 60);
    const lines = [...now.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([site, s]) => {
        const diff = mins(s) - mins(before.get(site) ?? 0);
        const change = before.has(site) ? (diff === 0 ? 'same as last week' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} min vs last week`) : 'new this week';
        return `• ${site}: ${mins(s)} min (${change})`;
      });
    const school = reasons.length ? ['', '"For school" unlocks:', ...reasons.map((r) => `• ${r.site}: ${r.reason}`)] : [];
    const text = ['Your focus week:', ...lines, ...school].join('\n');
    this.deps.say(text);
    return text;
  }
}
