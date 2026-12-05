/** Focus guard shared logic (M9, D-074): matching, local days, schedules, the session lock, the planner instruction, lines. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FOCUS_SETTINGS,
  addDays,
  localParts,
  looseningReason,
  matchesSite,
  normalizeSite,
  parseFocusInstruction,
  parseSchedule,
  scheduleActive,
  scheduleCovers,
  type FocusRule,
} from '../../src/shared/focus';
import { LINES, pickLine, validFreshLine } from '../../src/shared/focus-lines';

const site = (s: string) => normalizeSite(s)!;

describe('normalizeSite', () => {
  it.each([
    ['youtube.com', 'youtube.com', null],
    ['https://www.YouTube.com/', 'youtube.com', null],
    ['http://m.reddit.com/r/all/?sort=new#top', 'm.reddit.com', '/r/all'],
    ['youtube.com/shorts/', 'youtube.com', '/shorts'],
    ['WWW.Instagram.com/Reels', 'instagram.com', '/reels'],
  ])('%s → %s %s', (input, domain, path) => {
    expect(normalizeSite(input)).toEqual({ domain, path });
  });

  it.each(['', 'youtube', 'localhost', '127.0.0.1', 'youtube.com:8080', 'user:pw@youtube.com', 'you tube.com', '-bad-.com', 'javascript:alert(1)'])('refuses %j', (input) => {
    expect(normalizeSite(input)).toBeNull();
  });
});

describe('matchesSite', () => {
  it('matches the domain and its subdomains', () => {
    const ig = site('instagram.com');
    expect(matchesSite('https://instagram.com/', ig)).toBe(true);
    expect(matchesSite('https://www.instagram.com/p/abc', ig)).toBe(true);
    expect(matchesSite('http://help.instagram.com', ig)).toBe(true);
  });

  it('does not match look-alikes', () => {
    const ig = site('instagram.com');
    expect(matchesSite('https://instagram.com.evil.com/', ig)).toBe(false);
    expect(matchesSite('https://notinstagram.com/', ig)).toBe(false);
    expect(matchesSite('https://evil.com/instagram.com', ig)).toBe(false);
    expect(matchesSite('https://evil.com/?u=https://instagram.com', ig)).toBe(false);
    expect(matchesSite('file:///instagram.com', ig)).toBe(false);
    expect(matchesSite('chrome://newtab', ig)).toBe(false);
    expect(matchesSite('not a url', ig)).toBe(false);
  });

  it('matches a path prefix only at a segment boundary', () => {
    const shorts = site('youtube.com/shorts');
    expect(matchesSite('https://www.youtube.com/shorts', shorts)).toBe(true);
    expect(matchesSite('https://www.youtube.com/shorts/abc123?feature=x', shorts)).toBe(true);
    expect(matchesSite('https://www.youtube.com/Shorts/abc', shorts)).toBe(true);
    expect(matchesSite('https://www.youtube.com/shortsxyz', shorts)).toBe(false);
    expect(matchesSite('https://www.youtube.com/watch?v=shorts', shorts)).toBe(false);
  });
});

describe('local days (DST-safe)', () => {
  const LA = 'America/Los_Angeles';
  it('the day changes at local midnight, not UTC midnight', () => {
    expect(localParts(new Date('2026-12-05T07:59:00Z'), LA)).toMatchObject({ day: '2026-12-04', minute: 23 * 60 + 59 });
    expect(localParts(new Date('2026-12-05T08:00:00Z'), LA)).toMatchObject({ day: '2026-12-05', minute: 0, weekday: 6 });
  });

  it('spring forward and fall back keep the right day and wall-clock minute', () => {
    // 2026-03-08: 2:00 → 3:00 PDT. Midnight is still 08:00Z; 03:00 local is 10:00Z.
    expect(localParts(new Date('2026-03-08T08:00:00Z'), LA)).toMatchObject({ day: '2026-03-08', minute: 0 });
    expect(localParts(new Date('2026-03-08T10:00:00Z'), LA)).toMatchObject({ day: '2026-03-08', minute: 3 * 60 });
    expect(localParts(new Date('2026-03-09T06:59:00Z'), LA)).toMatchObject({ day: '2026-03-08', minute: 23 * 60 + 59 });
    expect(localParts(new Date('2026-03-09T07:00:00Z'), LA)).toMatchObject({ day: '2026-03-09', minute: 0 });
    // 2026-11-01: 2:00 → 1:00 PST. The day is 25 hours long; midnight after it is 08:00Z.
    expect(localParts(new Date('2026-11-02T07:59:00Z'), LA)).toMatchObject({ day: '2026-11-01', minute: 23 * 60 + 59 });
    expect(localParts(new Date('2026-11-02T08:00:00Z'), LA)).toMatchObject({ day: '2026-11-02', minute: 0 });
  });

  it('addDays works on calendar dates across DST and month ends', () => {
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addDays('2026-11-01', -6)).toBe('2026-10-26');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('schedules', () => {
  const work = { days: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '17:00' }] };
  it('is on inside its days and hours only', () => {
    expect(scheduleActive(work, 1, 9 * 60)).toBe(true);
    expect(scheduleActive(work, 1, 17 * 60)).toBe(false);
    expect(scheduleActive(work, 0, 12 * 60)).toBe(false);
  });

  it('a range past midnight belongs to the day it starts', () => {
    const night = { days: [5], ranges: [{ start: '22:00', end: '02:00' }] }; // Friday night
    expect(scheduleActive(night, 5, 23 * 60)).toBe(true);
    expect(scheduleActive(night, 6, 60)).toBe(true); // early Saturday
    expect(scheduleActive(night, 5, 60)).toBe(false); // early Friday belongs to Thursday
    expect(scheduleActive(night, 6, 23 * 60)).toBe(false);
  });

  it('covers: a longer schedule covers a shorter one, not the other way round', () => {
    const longer = { days: [0, 1, 2, 3, 4, 5, 6], ranges: [{ start: '08:00', end: '18:00' }] };
    expect(scheduleCovers(longer, work)).toBe(true);
    expect(scheduleCovers(work, longer)).toBe(false);
    expect(scheduleCovers({ ...work, ranges: [{ start: '09:00', end: '16:59' }] }, work)).toBe(false);
  });

  it.each([
    ['mon-fri 09:00-17:00', { days: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '17:00' }] }],
    ['weekends 10am-2pm', { days: [0, 6], ranges: [{ start: '10:00', end: '14:00' }] }],
    ['daily 22:00-02:00, 6-8', { days: [0, 1, 2, 3, 4, 5, 6], ranges: [{ start: '22:00', end: '02:00' }, { start: '06:00', end: '08:00' }] }],
    ['sat,sun 9:30 to 11:00', { days: [0, 6], ranges: [{ start: '09:30', end: '11:00' }] }],
    ['fri-mon 20:00-23:00', { days: [0, 1, 5, 6], ranges: [{ start: '20:00', end: '23:00' }] }],
  ])('parses %j', (text, expected) => {
    expect(parseSchedule(text)).toEqual(expected);
  });

  it.each(['9-5', 'someday 9:00-10:00', 'mon 25:00-26:00', 'mon 9:00-9:00', 'mon 13pm-2pm'])('refuses %j', (text) => {
    expect(parseSchedule(text)).toBeNull();
  });
});

describe('a focus session only lets rules get stricter', () => {
  const limit: FocusRule = { id: 'fr_aaaa', site: site('youtube.com'), kind: 'daily_limit', enabled: true, limitMin: 30, schedule: null };
  const sched: FocusRule = { id: 'fr_bbbb', site: site('reddit.com'), kind: 'schedule', enabled: true, limitMin: null, schedule: { days: [1, 2, 3, 4, 5], ranges: [{ start: '09:00', end: '17:00' }] } };
  const off: FocusRule = { ...limit, id: 'fr_cccc', enabled: false };
  const rules = [limit, sched, off];
  const s = DEFAULT_FOCUS_SETTINGS;

  it.each([
    ['removing an enabled rule', { op: 'remove' as const, id: 'fr_aaaa' }],
    ['removing by site', { op: 'remove_site' as const, site: 'youtube.com' }],
    ['turning a rule off', { op: 'update' as const, id: 'fr_aaaa', enabled: false }],
    ['raising a limit', { op: 'update' as const, id: 'fr_aaaa', limitMin: 31 }],
    ['shortening a schedule', { op: 'update' as const, id: 'fr_bbbb', schedule: { days: [1, 2, 3, 4], ranges: [{ start: '09:00', end: '17:00' }] } }],
    ['ending the session', { op: 'end_session' as const }],
    ['allowing more snoozes', { op: 'settings' as const, settings: { snoozesPerDay: 3 } }],
  ])('refuses %s', (_label, op) => {
    expect(looseningReason(op, rules, s)).not.toBeNull();
  });

  it.each([
    ['adding a rule', { op: 'add' as const, site: 'x.com', kind: 'always' as const }],
    ['lowering a limit', { op: 'update' as const, id: 'fr_aaaa', limitMin: 10 }],
    ['widening a schedule', { op: 'update' as const, id: 'fr_bbbb', schedule: { days: [0, 1, 2, 3, 4, 5, 6], ranges: [{ start: '08:00', end: '18:00' }] } }],
    ['turning a rule on', { op: 'update' as const, id: 'fr_cccc', enabled: true }],
    ['removing a rule that was off', { op: 'remove' as const, id: 'fr_cccc' }],
    ['extending the session', { op: 'start_session' as const, sites: [], minutes: 30 }],
    ['fewer snoozes', { op: 'settings' as const, settings: { snoozesPerDay: 1 } }],
    ['turning speech off', { op: 'settings' as const, settings: { speakAloud: false } }],
  ])('allows %s', (_label, op) => {
    expect(looseningReason(op, rules, s)).toBeNull();
  });
});

describe('the planner focus_rule instruction', () => {
  it('add: limit, schedule, or always', () => {
    expect(parseFocusInstruction('action=add; site=youtube.com; limit_min=30')).toMatchObject({ ok: true, command: { action: 'add', kind: 'daily_limit', limitMin: 30, site: { domain: 'youtube.com' } } });
    expect(parseFocusInstruction('action=add; site=https://www.reddit.com/; schedule=mon-fri 09:00-17:00')).toMatchObject({
      ok: true,
      command: { kind: 'schedule', schedule: { days: [1, 2, 3, 4, 5] }, site: { domain: 'reddit.com', path: null } },
    });
    expect(parseFocusInstruction('action=add; site=instagram.com; limit_min=; schedule=')).toMatchObject({ ok: true, command: { kind: 'always' } });
  });

  it('start_session with a site list, end_session, remove', () => {
    expect(parseFocusInstruction('action=start_session; site=youtube.com, reddit.com; minutes=90')).toMatchObject({ ok: true, command: { action: 'start_session', minutes: 90, sites: [{ domain: 'youtube.com' }, { domain: 'reddit.com' }] } });
    expect(parseFocusInstruction('action=start_session; minutes=25')).toMatchObject({ ok: true, command: { sites: [] } });
    expect(parseFocusInstruction('action=end_session')).toEqual({ ok: true, command: { action: 'end_session' } });
    expect(parseFocusInstruction('action=remove; site=youtube.com')).toMatchObject({ ok: true, command: { action: 'remove' } });
  });

  it.each([
    ['an unknown key', 'action=add; site=youtube.com; script=do shell script "x"'],
    ['an unknown action', 'action=delete_everything'],
    ['a bad site', 'action=add; site=localhost'],
    ['two sites to add', 'action=add; site=a.com, b.com'],
    ['a limit and a schedule', 'action=add; site=a.com; limit_min=5; schedule=daily 9-10'],
    ['a non-numeric limit', 'action=add; site=a.com; limit_min=lots'],
    ['a session without minutes', 'action=start_session; site=a.com'],
    ['a session too long', 'action=start_session; minutes=100000'],
    ['an unreadable schedule', 'action=add; site=a.com; schedule=whenever'],
  ])('refuses %s', (_label, text) => {
    expect(parseFocusInstruction(text).ok).toBe(false);
  });
});

describe('lines', () => {
  it('has about 30 pre-written lines per stage, each short enough to speak', () => {
    for (const stage of ['warn', 'scold', 'block'] as const) {
      expect(LINES[stage].length).toBeGreaterThanOrEqual(28);
      for (const l of LINES[stage]) expect(l.length).toBeLessThanOrEqual(160);
    }
  });

  it('never repeats the same line back to back, and skips lines whose slots are empty', () => {
    let last: number | null = null;
    const seq = [0, 0.99, 0.5, 0.5, 0.5, 0.1, 0.1];
    for (const r of seq) {
      const pick = pickLine('scold', { site: 'youtube.com', minutes: null, deadline: null }, last, () => r);
      expect(pick.index).not.toBe(last);
      expect(pick.text).not.toMatch(/\{|\}/);
      expect(LINES.scold[pick.index]).not.toMatch(/\{minutes\}|\{deadline\}/);
      last = pick.index;
    }
  });

  it('fills every slot it uses', () => {
    const pick = pickLine('scold', { site: 'reddit.com', minutes: 42, deadline: 'CSE 311 midterm 1 on Tuesday' }, null, () => 0.6);
    expect(pick.text).not.toMatch(/\{|\}/);
  });

  it('validFreshLine keeps short plain lines and refuses links, markup and long text', () => {
    expect(validFreshLine('  "YouTube can wait. Your midterm cannot."  ')).toBe('YouTube can wait. Your midterm cannot.');
    expect(validFreshLine('Go to https://example.com instead')).toBeNull();
    expect(validFreshLine('Try www.khanacademy.org')).toBeNull();
    expect(validFreshLine('Off youtube.com, now')).toBeNull();
    expect(validFreshLine('<b>no</b>')).toBeNull();
    expect(validFreshLine('two\nlines')).toBeNull();
    expect(validFreshLine('x'.repeat(161))).toBeNull();
    expect(validFreshLine('')).toBeNull();
  });
});
