/**
 * Focus guard (M9, D-074): site limits with nagging and a blocking screen.
 * Pure, renderer-safe code: site matching, rule schemas, local-day and
 * schedule maths (by wall clock in the user's time zone, so DST-safe), the
 * "tighten, never loosen" check for focus sessions, and the planner's
 * focus_rule instruction parser. No full URLs, titles or visit times are
 * ever stored; usage is seconds per rule site per local day.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Browsers

export interface FocusBrowser {
  bundleId: string;
  name: string;
  /** Somi can read the active tab's URL with a fixed AppleScript. */
  supported: boolean;
  /** What was checked on the development Mac (D-074). */
  note: string;
}

export const FOCUS_BROWSERS: readonly FocusBrowser[] = [
  { bundleId: 'com.google.Chrome', name: 'Google Chrome', supported: true, note: 'Checked on this Mac.' },
  { bundleId: 'com.brave.Browser', name: 'Brave', supported: true, note: 'Same scripting dictionary as Chrome (checked).' },
  { bundleId: 'com.microsoft.edgemac', name: 'Microsoft Edge', supported: true, note: 'Not tested on this Mac yet.' },
  { bundleId: 'company.thebrowser.Browser', name: 'Arc', supported: true, note: 'Not tested on this Mac yet; the blocking screen may cover the whole display.' },
  { bundleId: 'com.vivaldi.Vivaldi', name: 'Vivaldi', supported: true, note: 'Not tested on this Mac yet.' },
  { bundleId: 'org.mozilla.firefox', name: 'Firefox', supported: false, note: 'Not supported: Firefox has no AppleScript for reading the tab URL.' },
  { bundleId: 'com.apple.Safari', name: 'Safari', supported: false, note: 'Not supported.' },
];

export const isSupportedBrowser = (bundleId: string | null): boolean => FOCUS_BROWSERS.some((b) => b.bundleId === bundleId && b.supported);

// ---------------------------------------------------------------------------
// Sites

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
export const FocusSite = z
  .object({
    domain: z
      .string()
      .min(3)
      .max(253)
      .refine((d) => d.split('.').length >= 2 && d.split('.').every((l) => LABEL.test(l)) && /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(d.split('.').at(-1)!), 'not a domain'),
    /** A path prefix ("/shorts"), lowercase, no trailing slash; null → the whole site. */
    path: z
      .string()
      .max(100)
      .regex(/^(?:\/[a-z0-9._~%!$&'()*+,;=:@-]+)+$/)
      .nullable(),
  })
  .strict();
export type FocusSite = z.infer<typeof FocusSite>;

/**
 * User input → a site: strips the scheme, "www.", query, fragment and trailing
 * slashes; lowercases. "https://www.YouTube.com/shorts/" → youtube.com/shorts.
 * Null when it isn't a plain domain (ports, credentials, IPs, single labels).
 */
export function normalizeSite(input: string): FocusSite | null {
  let s = input.trim().toLowerCase();
  if (!s || s.length > 300 || /\s/.test(s)) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.split(/[?#]/)[0]!;
  let url: URL;
  try {
    url = new URL(`https://${s}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  const domain = url.hostname.replace(/\.$/, '').replace(/^www\./, '');
  const rawPath = decodeSafe(url.pathname).toLowerCase().replace(/\/+$/, '');
  const parsed = FocusSite.safeParse({ domain, path: rawPath === '' ? null : rawPath });
  return parsed.success ? parsed.data : null;
}

function decodeSafe(p: string): string {
  try {
    return encodeURI(decodeURI(p));
  } catch {
    return p;
  }
}

/** "youtube.com" or "youtube.com/shorts": the key usage and unlocks are stored under, and what Somi says. */
export const siteKey = (site: FocusSite): string => `${site.domain}${site.path ?? ''}`;

/** The name sent to Claude for fresh lines: the domain's first label only ("youtube"). Never a URL. */
export const siteName = (site: FocusSite): string => site.domain.split('.')[0]!;

/**
 * Does this URL belong to the site? The host equals the domain or ends in
 * "." + domain (so notinstagram.com and instagram.com.evil.com don't match);
 * then the path, if any, is a prefix at a segment boundary.
 */
export function matchesSite(rawUrl: string, site: FocusSite): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host !== site.domain && !host.endsWith(`.${site.domain}`)) return false;
  if (!site.path) return true;
  const path = decodeSafe(url.pathname).toLowerCase();
  return path === site.path || path.startsWith(`${site.path}/`);
}

// ---------------------------------------------------------------------------
// Rules, sessions, settings

export const HHMM = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM.');
export const TimeRange = z
  .object({ start: HHMM, end: HHMM })
  .strict()
  .refine((r) => r.start !== r.end, 'A time range needs a different start and end.');
export type TimeRange = z.infer<typeof TimeRange>;
/** days: 0 = Sunday … 6 = Saturday. A range whose end is before its start runs past midnight. */
export const FocusSchedule = z
  .object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), ranges: z.array(TimeRange).min(1).max(4) })
  .strict();
export type FocusSchedule = z.infer<typeof FocusSchedule>;

export const FocusRuleKind = z.enum(['always', 'daily_limit', 'schedule']);
export type FocusRuleKind = z.infer<typeof FocusRuleKind>;
export const FocusRuleId = z.string().regex(/^fr_[a-z0-9]{4,32}$/);
export const MAX_LIMIT_MIN = 1440;

export const FocusRule = z
  .object({
    id: FocusRuleId,
    site: FocusSite,
    kind: FocusRuleKind,
    enabled: z.boolean(),
    limitMin: z.number().int().min(1).max(MAX_LIMIT_MIN).nullable(),
    schedule: FocusSchedule.nullable(),
  })
  .strict()
  .refine((r) => (r.kind === 'daily_limit') === (r.limitMin !== null) && (r.kind === 'schedule') === (r.schedule !== null), 'rule fields do not match its kind');
export type FocusRule = z.infer<typeof FocusRule>;

const isoUtc = z.string().datetime();
export const MAX_SESSION_MIN = 720;
export const FocusSession = z.object({ sites: z.array(FocusSite).min(1).max(30), startedAt: isoUtc, endsAt: isoUtc }).strict();
export type FocusSession = z.infer<typeof FocusSession>;

export const FocusSettings = z
  .object({
    /** "Speak scoldings aloud" (separate from Speak replies). */
    speakAloud: z.boolean(),
    /** "Write fresh lines with Claude": off by default; sends only site name, minutes and a deadline title. */
    freshLines: z.boolean(),
    /** "5 more minutes" per site per day. */
    snoozesPerDay: z.number().int().min(0).max(5),
  })
  .strict();
export type FocusSettings = z.infer<typeof FocusSettings>;
export const DEFAULT_FOCUS_SETTINGS: FocusSettings = { speakAloud: true, freshLines: false, snoozesPerDay: 2 };

export const MAX_RULES = 50;

/** What Settings and the planner may ask for. The runtime validates and applies the session lock. */
export const FocusOp = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('add'),
      site: z.string().max(300),
      kind: FocusRuleKind,
      limitMin: z.number().int().min(1).max(MAX_LIMIT_MIN).nullable().optional(),
      schedule: FocusSchedule.nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('update'),
      id: FocusRuleId,
      enabled: z.boolean().optional(),
      limitMin: z.number().int().min(1).max(MAX_LIMIT_MIN).optional(),
      schedule: FocusSchedule.optional(),
    })
    .strict(),
  z.object({ op: z.literal('remove'), id: FocusRuleId }).strict(),
  /** The planner removes by site (every rule for it). */
  z.object({ op: z.literal('remove_site'), site: z.string().max(300) }).strict(),
  z.object({ op: z.literal('start_session'), sites: z.array(z.string().max(300)).max(30), minutes: z.number().int().min(1).max(MAX_SESSION_MIN) }).strict(),
  z.object({ op: z.literal('end_session') }).strict(),
  z.object({ op: z.literal('settings'), settings: FocusSettings.partial().strict() }).strict(),
]);
export type FocusOp = z.infer<typeof FocusOp>;

export const FocusOpResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), message: z.string().max(400) }).strict(),
  z.object({ ok: z.literal(false), error: z.string().max(400) }).strict(),
]);
export type FocusOpResult = z.infer<typeof FocusOpResult>;

// ---------------------------------------------------------------------------
// Local time (wall clock in the user's zone: a day starts at local midnight, DST-safe)

export interface LocalParts {
  /** YYYY-MM-DD in the zone. */
  day: string;
  /** 0 = Sunday. */
  weekday: number;
  /** Minutes since local midnight (0–1439). */
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    }
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export function localParts(at: Date, timeZone: string): LocalParts {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS.indexOf(String(parts.weekday).toLowerCase().slice(0, 3) as (typeof WEEKDAYS)[number]),
    minute: hour * 60 + Number(parts.minute),
  };
}

/** Calendar arithmetic on a YYYY-MM-DD key (done in UTC, so no DST effects). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const toMinute = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Is the schedule on at this local weekday and minute? Ranges past midnight belong to the day they start. */
export function scheduleActive(schedule: FocusSchedule, weekday: number, minute: number): boolean {
  const prev = (weekday + 6) % 7;
  return schedule.ranges.some((r) => {
    const s = toMinute(r.start);
    const e = toMinute(r.end);
    if (s < e) return schedule.days.includes(weekday) && minute >= s && minute < e;
    return (schedule.days.includes(weekday) && minute >= s) || (schedule.days.includes(prev) && minute < e);
  });
}

/** Minutes of the week the schedule covers (for the "only tighter" check). */
function coverage(schedule: FocusSchedule): Uint8Array {
  const week = new Uint8Array(7 * 1440);
  for (let d = 0; d < 7; d++) for (let m = 0; m < 1440; m++) if (scheduleActive(schedule, d, m)) week[d * 1440 + m] = 1;
  return week;
}

/** Does `next` block at least everything `prev` blocked? */
export function scheduleCovers(next: FocusSchedule, prev: FocusSchedule): boolean {
  const a = coverage(prev);
  const b = coverage(next);
  for (let i = 0; i < a.length; i++) if (a[i] && !b[i]) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Focus sessions only get stricter

export const sessionActive = (session: FocusSession | null, now: Date): session is FocusSession => session !== null && Date.parse(session.endsAt) > now.getTime();

/**
 * Why this change loosens the rules during a focus session, or null when it
 * only tightens them (or changes nothing that blocks). Code decides; the
 * model or Settings can't talk their way past it.
 */
export function looseningReason(op: FocusOp, rules: readonly FocusRule[], settings: FocusSettings): string | null {
  switch (op.op) {
    case 'add':
    case 'start_session':
      return null;
    case 'end_session':
      return 'end the focus session early';
    case 'remove': {
      const rule = rules.find((r) => r.id === op.id);
      return rule?.enabled ? `remove the rule for ${siteKey(rule.site)}` : null;
    }
    case 'remove_site': {
      const site = normalizeSite(op.site);
      return site && rules.some((r) => r.enabled && siteKey(r.site) === siteKey(site)) ? `remove the rules for ${siteKey(site)}` : null;
    }
    case 'update': {
      const rule = rules.find((r) => r.id === op.id);
      if (!rule) return null;
      const name = siteKey(rule.site);
      if (rule.enabled && op.enabled === false) return `turn off the rule for ${name}`;
      if (!rule.enabled && op.enabled !== true) return null; // editing a rule that's off blocks nothing yet
      if (op.limitMin !== undefined && rule.limitMin !== null && op.limitMin > rule.limitMin) return `raise the limit for ${name}`;
      if (op.schedule !== undefined && rule.schedule !== null && !scheduleCovers(op.schedule, rule.schedule)) return `shorten the schedule for ${name}`;
      return null;
    }
    case 'settings':
      return op.settings.snoozesPerDay !== undefined && op.settings.snoozesPerDay > settings.snoozesPerDay ? 'allow more "5 more minutes"' : null;
  }
}

// ---------------------------------------------------------------------------
// The planner's focus_rule instruction (D-074)

const DAY_WORDS: Record<string, number[]> = {
  daily: [0, 1, 2, 3, 4, 5, 6],
  everyday: [0, 1, 2, 3, 4, 5, 6],
  all: [0, 1, 2, 3, 4, 5, 6],
  weekdays: [1, 2, 3, 4, 5],
  weekends: [0, 6],
};

function dayIndex(word: string): number {
  const w = word.slice(0, 3);
  return word.length >= 3 && WEEKDAYS.some((d) => word.startsWith(d)) ? WEEKDAYS.indexOf(w as (typeof WEEKDAYS)[number]) : -1;
}

function parseDays(text: string): number[] | null {
  const t = text.toLowerCase().replace(/every\s+day/g, 'everyday').trim();
  const out = new Set<number>();
  for (const tok of t.split(/[\s,]+/).filter(Boolean)) {
    if (DAY_WORDS[tok]) DAY_WORDS[tok]!.forEach((d) => out.add(d));
    else if (tok.includes('-')) {
      const [a, b] = tok.split('-');
      const s = dayIndex(a ?? '');
      const e = dayIndex(b ?? '');
      if (s < 0 || e < 0) return null;
      for (let d = s; ; d = (d + 1) % 7) {
        out.add(d);
        if (d === e) break;
      }
    } else {
      const d = dayIndex(tok);
      if (d < 0) return null;
      out.add(d);
    }
  }
  return out.size ? [...out].sort() : null;
}

function parseTime(text: string): string | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  const ampm = m[3]?.toLowerCase();
  if (min > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ampm === 'pm' ? 12 : 0);
  } else if (h > 23 || (m[2] === undefined && h > 23)) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "mon-fri 09:00-17:00", "weekends 10am-2pm", "daily 22:00-02:00, 6:00-8:00" → a schedule, or null. */
export function parseSchedule(text: string): FocusSchedule | null {
  const m = /^\s*([a-z,\s-]+?)\s+(\d.*)$/i.exec(text);
  if (!m) return null;
  const days = parseDays(m[1]!);
  if (!days) return null;
  const ranges: TimeRange[] = [];
  for (const part of m[2]!.split(',')) {
    const r = /^\s*(.+?)\s*(?:-|–|to)\s*(.+?)\s*$/i.exec(part);
    if (!r) return null;
    const start = parseTime(r[1]!);
    const end = parseTime(r[2]!);
    if (!start || !end || start === end) return null;
    ranges.push({ start, end });
  }
  const parsed = FocusSchedule.safeParse({ days, ranges });
  return parsed.success ? parsed.data : null;
}

export type FocusCommand =
  | { action: 'add'; site: FocusSite; kind: FocusRuleKind; limitMin: number | null; schedule: FocusSchedule | null }
  | { action: 'remove'; site: FocusSite }
  | { action: 'start_session'; sites: FocusSite[]; minutes: number }
  | { action: 'end_session' };

const KEYS = new Set(['action', 'site', 'limit_min', 'schedule', 'minutes']);

/**
 * "action=add|remove|start_session|end_session; site=<domain>; limit_min=<n>;
 * schedule=<days hh:mm-hh:mm>; minutes=<n>" → a command, or the problem in
 * plain words. Unknown keys or values are refused, never guessed.
 */
export function parseFocusInstruction(instruction: string): { ok: true; command: FocusCommand } | { ok: false; problem: string } {
  const fields: Record<string, string> = {};
  for (const part of instruction.split(';')) {
    if (!part.trim()) continue;
    const m = /^\s*([a-z_]+)\s*=\s*(.*?)\s*$/i.exec(part);
    if (!m || !KEYS.has(m[1]!.toLowerCase())) return { ok: false, problem: "I couldn't read that focus rule, so I didn't change anything." };
    fields[m[1]!.toLowerCase()] = m[2]!;
  }
  const action = (fields.action ?? '').toLowerCase();
  const sites = (fields.site ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((s) => ({ raw: s, site: normalizeSite(s) }));
  const bad = sites.find((s) => !s.site);
  if (bad) return { ok: false, problem: `"${bad.raw.slice(0, 60)}" isn't a website I can watch, so I didn't change anything.` };
  const valid = sites.map((s) => s.site!);
  const num = (v: string | undefined, max: number): number | null | 'bad' => {
    if (v === undefined || v === '') return null;
    if (!/^\d{1,5}$/.test(v)) return 'bad';
    const n = Number(v);
    return n >= 1 && n <= max ? n : 'bad';
  };

  if (action === 'add') {
    if (valid.length !== 1) return { ok: false, problem: 'Tell me one website to block or limit, like youtube.com.' };
    const limit = num(fields.limit_min, MAX_LIMIT_MIN);
    if (limit === 'bad') return { ok: false, problem: `A daily limit needs a number of minutes from 1 to ${MAX_LIMIT_MIN}.` };
    const scheduleText = fields.schedule?.trim() ?? '';
    const schedule = scheduleText ? parseSchedule(scheduleText) : null;
    if (scheduleText && !schedule) return { ok: false, problem: 'I couldn\'t read that schedule. Try days and times like "mon-fri 09:00-17:00".' };
    if (limit !== null && schedule) return { ok: false, problem: 'One rule at a time: a daily limit or a schedule, not both.' };
    const kind: FocusRuleKind = limit !== null ? 'daily_limit' : schedule ? 'schedule' : 'always';
    return { ok: true, command: { action: 'add', site: valid[0]!, kind, limitMin: limit, schedule } };
  }
  if (action === 'remove') {
    if (valid.length !== 1) return { ok: false, problem: 'Tell me which website to stop limiting.' };
    return { ok: true, command: { action: 'remove', site: valid[0]! } };
  }
  if (action === 'start_session') {
    const minutes = num(fields.minutes, MAX_SESSION_MIN);
    if (minutes === null || minutes === 'bad') return { ok: false, problem: `A focus session needs a length from 1 to ${MAX_SESSION_MIN} minutes.` };
    return { ok: true, command: { action: 'start_session', sites: valid, minutes } };
  }
  if (action === 'end_session') return { ok: true, command: { action: 'end_session' } };
  return { ok: false, problem: "I couldn't tell what to do with that focus rule, so I didn't change anything." };
}

/** A planner command → the op the runtime applies (same path as Settings). */
export function commandToOp(c: FocusCommand): FocusOp {
  switch (c.action) {
    case 'add':
      return { op: 'add', site: siteKey(c.site), kind: c.kind, limitMin: c.limitMin, schedule: c.schedule };
    case 'remove':
      return { op: 'remove_site', site: siteKey(c.site) };
    case 'start_session':
      return { op: 'start_session', sites: c.sites.map(siteKey), minutes: c.minutes };
    case 'end_session':
      return { op: 'end_session' };
  }
}

// ---------------------------------------------------------------------------
// Describing rules (Settings, chat)

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeDays(days: readonly number[]): string {
  const set = [...new Set(days)].sort();
  if (set.length === 7) return 'every day';
  if (set.join() === '1,2,3,4,5') return 'weekdays';
  if (set.join() === '0,6') return 'weekends';
  return set.map((d) => DAY_LABEL[d]).join(', ');
}

export function describeRule(rule: Pick<FocusRule, 'site' | 'kind' | 'limitMin' | 'schedule'>): string {
  const name = siteKey(rule.site);
  if (rule.kind === 'always') return `${name}: always blocked`;
  if (rule.kind === 'daily_limit') return `${name}: ${rule.limitMin} min a day`;
  const s = rule.schedule!;
  return `${name}: blocked ${describeDays(s.days)} ${s.ranges.map((r) => `${r.start}–${r.end}`).join(', ')}`;
}

// ---------------------------------------------------------------------------
// Runtime ⇄ main: observations and what to do about them

export const FocusObservation = z
  .object({
    /** A supported browser is frontmost and its active tab's URL was read. */
    url: z.string().max(4096).nullable(),
    /** The front window is private (incognito/InPrivate): counts toward totals, no activity entries. */
    private: z.boolean(),
    /** Idle more than 60 s, screen locked or asleep: nothing is counted. */
    idle: z.boolean(),
    /** Somi is Hidden: no bubbles, speech or blocking screen. */
    hidden: z.boolean(),
  })
  .strict();
export type FocusObservation = z.infer<typeof FocusObservation>;

export const BlockReason = z.enum(['always', 'limit', 'schedule', 'session']);
export type BlockReason = z.infer<typeof BlockReason>;

export const BlockView = z
  .object({
    site: FocusSite,
    label: z.string().max(200),
    line: z.string().max(300),
    reason: BlockReason,
    snoozesLeft: z.number().int().min(0).max(5),
  })
  .strict();
export type BlockView = z.infer<typeof BlockView>;

export const FocusDirective = z
  .object({
    bubble: z.string().max(1500).nullable(),
    speak: z.string().max(300).nullable(),
    block: BlockView.nullable(),
  })
  .strict();
export type FocusDirective = z.infer<typeof FocusDirective>;

export const FocusAllow = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('snooze'), site: FocusSite }).strict(),
  z.object({ kind: z.literal('school'), site: FocusSite, reason: z.string().trim().min(1).max(200) }).strict(),
]);
export type FocusAllow = z.infer<typeof FocusAllow>;

/** What the snapshot carries for Settings (no URLs; sites and totals only). */
export const FocusView = z
  .object({
    rules: z.array(FocusRule),
    session: FocusSession.nullable(),
    settings: FocusSettings,
    /** Seconds today per rule site. */
    today: z.array(z.object({ site: z.string(), seconds: z.number().int().nonnegative() })),
    /** Any enabled rule or a running session: main polls only then. */
    active: z.boolean(),
  })
  .strict();
export type FocusView = z.infer<typeof FocusView>;

/** The user's block-screen buttons (renderer → main). */
export const BlockAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('close_tab') }).strict(),
  z.object({ action: z.literal('snooze') }).strict(),
  /** Typing a reason needs keyboard focus: the window becomes focusable until it loses focus. */
  z.object({ action: z.literal('type') }).strict(),
  z.object({ action: z.literal('school'), reason: z.string().trim().min(1).max(200) }).strict(),
]);
export type BlockAction = z.infer<typeof BlockAction>;
