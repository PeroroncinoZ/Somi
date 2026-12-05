/**
 * Focus guard (M9, D-074), runtime side: counting, the local day, escalation,
 * the spoken-line limit, unlocks, the focus-session lock (Settings and the
 * planner), fresh lines and the weekly summary. Fake clock and observations;
 * no browser, no network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { BLOCK_AFTER_MS, REENTRY_GRACE_MS, SCHOOL_MS, SNOOZE_MS, SPEAK_EVERY_MS } from '../../src/runtime/focus-guard';
import { normalizeSite, type FocusDirective, type FocusObservation } from '../../src/shared/focus';
import { LINES, fillLine } from '../../src/shared/focus-lines';

/** Every pre-written scolding as filled for youtube.com with no minutes or deadline known. */
const POOL = new Set(LINES.scold.filter((t) => !/\{minutes\}|\{deadline\}/.test(t)).map((t) => fillLine(t, { site: 'youtube.com', minutes: null, deadline: null })));
import { FakeGoogle } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeModel, oneStep } from '../fake-model';
import { openLiveRuntime, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

const YT = 'https://www.youtube.com/watch?v=abc';
const DOCS = 'https://docs.google.com/document/d/1';
const YT_SITE = normalizeSite('youtube.com')!;

/** Wednesday 2026-12-02, 10:00 in Los Angeles (Somi's default time zone). */
function setup(start = '2026-12-02T18:00:00.000Z') {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock(start);
  const model = new FakeModel();
  const rt = openLiveRuntime(dir, clock, new FakeGoogle(), sequentialIds(), new FakeMessages(), model);
  rt.engine.start();
  return { rt, clock, model, guard: rt.engine.focus };
}

const obs = (url: string | null, extra: Partial<FocusObservation> = {}): FocusObservation => ({ url, private: false, idle: false, hidden: false, ...extra });

/** Observes every 5 s for `seconds` (as main does), returning every directive. */
async function stay(rt: Runtime, clock: ManualClock, url: string | null, seconds: number, extra: Partial<FocusObservation> = {}): Promise<FocusDirective[]> {
  const out: FocusDirective[] = [];
  for (let t = 0; t < seconds; t += 5) {
    clock.advance(5000);
    out.push(await rt.engine.focus.observe(obs(url, extra)));
  }
  return out;
}

const usage = (rt: Runtime, day: string, site = 'youtube.com') =>
  (rt.db.prepare('SELECT seconds FROM focus_usage WHERE day = ? AND site = ?').get(day, site) as { seconds: number } | undefined)?.seconds ?? 0;
const seedUsage = (rt: Runtime, day: string, seconds: number, site = 'youtube.com') =>
  rt.db.prepare('INSERT INTO focus_usage (day, site, seconds) VALUES (?, ?, ?) ON CONFLICT(day, site) DO UPDATE SET seconds = excluded.seconds').run(day, site, seconds);
const blocks = (rt: Runtime) => (rt.db.prepare("SELECT detail FROM activity WHERE kind = 'focus_block' ORDER BY id").all() as { detail: string }[]).map((r) => r.detail);

function addLimit(rt: Runtime, minutes: number, site = 'youtube.com') {
  const res = rt.engine.focus.apply({ op: 'add', site, kind: 'daily_limit', limitMin: minutes });
  expect(res.ok).toBe(true);
  return rt.engine.focus.rules().at(-1)!;
}

describe('counting', () => {
  it('counts only while the browser shows a rule site and the user is not idle; private windows count too', async () => {
    const { rt, clock } = setup();
    addLimit(rt, 120);
    await rt.engine.focus.observe(obs(YT));
    await stay(rt, clock, YT, 60);
    expect(usage(rt, '2026-12-02')).toBe(60);
    await stay(rt, clock, DOCS, 60); // another site
    await stay(rt, clock, null, 60); // another app in front
    await stay(rt, clock, YT, 60, { idle: true }); // idle, locked or asleep
    expect(usage(rt, '2026-12-02')).toBe(60);
    await stay(rt, clock, YT, 30, { private: true });
    expect(usage(rt, '2026-12-02')).toBe(90);
    // A long gap (sleep, a stalled check) adds at most 10 s.
    clock.advance(10 * 60_000);
    await rt.engine.focus.observe(obs(YT));
    expect(usage(rt, '2026-12-02')).toBe(100);
  });

  it('sites without a rule, and rules that are off, are not counted at all', async () => {
    const { rt, clock } = setup();
    const rule = addLimit(rt, 120);
    rt.engine.focus.apply({ op: 'update', id: rule.id, enabled: false });
    await stay(rt, clock, YT, 30);
    await stay(rt, clock, 'https://news.ycombinator.com/', 30);
    expect(rt.db.prepare('SELECT COUNT(*) AS n FROM focus_usage').get()).toEqual({ n: 0 });
  });

  it('a new day starts at local midnight, including on DST days', async () => {
    // 2026-11-01 is the 25-hour day in Los Angeles; local midnight after it is 08:00Z.
    const { rt, clock } = setup('2026-11-02T07:59:30.000Z');
    addLimit(rt, 120);
    await rt.engine.focus.observe(obs(YT));
    await stay(rt, clock, YT, 25); // → 07:59:55Z, still Nov 1 locally
    await stay(rt, clock, YT, 10); // → 08:00:05Z, Nov 2
    expect(usage(rt, '2026-11-01')).toBe(25);
    expect(usage(rt, '2026-11-02')).toBe(10);
    // The daily limit uses today's total only.
    expect(rt.engine.focus.view().today).toEqual([{ site: 'youtube.com', seconds: 10 }]);
  });

  it('keeps 30 days of usage', async () => {
    const { rt, clock } = setup();
    addLimit(rt, 120);
    seedUsage(rt, '2026-11-01', 100);
    seedUsage(rt, '2026-11-02', 100);
    seedUsage(rt, '2026-11-03', 100);
    await rt.engine.focus.observe(obs(YT)); // the first observation only starts the clock
    await stay(rt, clock, YT, 5);
    const days = (rt.db.prepare('SELECT day FROM focus_usage ORDER BY day').all() as { day: string }[]).map((r) => r.day);
    expect(days).toEqual(['2026-11-02', '2026-11-03', '2026-12-02']);
  });
});

describe('escalation', () => {
  it('nudges 5 minutes before the limit, scolds (with speech) at the limit, and blocks 30 s later', async () => {
    const { rt, clock } = setup();
    addLimit(rt, 10);
    seedUsage(rt, '2026-12-02', 5 * 60 + 30); // 4.5 minutes left
    const first = await stay(rt, clock, YT, 10);
    expect(first[0]!.bubble).toMatch(/youtube\.com/);
    expect(first[0]!.speak).toBeNull();
    expect(first[0]!.block).toBeNull();
    expect(first.slice(1).every((d) => d.bubble === null)).toBe(true); // once

    seedUsage(rt, '2026-12-02', 600); // limit reached
    const [scold] = await stay(rt, clock, YT, 5);
    expect(scold!.bubble).toBeTruthy();
    expect(scold!.speak).toBe(scold!.bubble);
    expect(scold!.block).toBeNull();
    expect([...LINES.scold].map((t) => fillLine(t, { site: 'youtube.com', minutes: 10, deadline: null }))).toContain(scold!.bubble);

    const waiting = await stay(rt, clock, YT, BLOCK_AFTER_MS / 1000 - 5);
    expect(waiting.every((d) => d.block === null && d.bubble === null)).toBe(true);
    const [blocked] = await stay(rt, clock, YT, 5);
    expect(blocked!.block).toMatchObject({ label: 'youtube.com', reason: 'limit', snoozesLeft: 2 });
    expect(blocked!.block!.line.length).toBeGreaterThan(5);
    expect(blocks(rt)).toEqual(['Blocked youtube.com']);
  });

  it('the screen goes when you leave; back within a minute it returns at once; later you start at stage 2 again', async () => {
    const { rt, clock } = setup();
    rt.engine.focus.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    await stay(rt, clock, YT, 35);
    expect((await stay(rt, clock, YT, 5))[0]!.block).not.toBeNull();
    expect((await stay(rt, clock, DOCS, 5))[0]!.block).toBeNull(); // tab moved to an allowed site
    expect((await stay(rt, clock, null, 5))[0]!.block).toBeNull(); // another app
    const back = await stay(rt, clock, YT, 5);
    expect(back[0]!.block).not.toBeNull(); // flipping tabs doesn't buy a fresh 30 s
    expect(back[0]!.bubble).toBeNull();

    clock.advance(REENTRY_GRACE_MS + 1000);
    await rt.engine.focus.observe(obs(DOCS));
    const again = await stay(rt, clock, YT, 5);
    expect(again[0]!.bubble).toBeTruthy(); // stage 2, not stage 1
    expect(again[0]!.block).toBeNull();
    expect(again[0]!.speak).toBeNull(); // spoken lines: once per 10 minutes
    expect(blocks(rt)).toEqual(['Blocked youtube.com', 'Blocked youtube.com']);
  });

  it('speaks at most one line per 10 minutes, and not at all with "Speak scoldings aloud" off', async () => {
    const { rt, clock } = setup();
    rt.engine.focus.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    const spoken: string[] = [];
    for (let i = 0; i < 12; i++) {
      // re-enter every 2 minutes
      const [d] = await stay(rt, clock, YT, 5);
      if (d!.speak) spoken.push(d!.speak);
      clock.advance(2 * 60_000);
      await rt.engine.focus.observe(obs(null));
    }
    // 12 entries over ~24 minutes → spoken at 0, ~10 and ~20 minutes.
    expect(spoken).toHaveLength(3);
    rt.engine.focus.apply({ op: 'settings', settings: { speakAloud: false } });
    clock.advance(SPEAK_EVERY_MS);
    await rt.engine.focus.observe(obs(null));
    const [d] = await stay(rt, clock, YT, 5);
    expect(d!.bubble).toBeTruthy();
    expect(d!.speak).toBeNull();
  });

  it('Hidden: counted, but no bubble, no speech and no blocking screen', async () => {
    const { rt, clock } = setup();
    addLimit(rt, 1);
    seedUsage(rt, '2026-12-02', 120);
    await rt.engine.focus.observe(obs(YT, { hidden: true }));
    const ds = await stay(rt, clock, YT, 60, { hidden: true });
    expect(ds.every((d) => d.bubble === null && d.speak === null && d.block === null)).toBe(true);
    expect(usage(rt, '2026-12-02')).toBe(180);
  });

  it('a private window is blocked like any other, but leaves no activity entry', async () => {
    const { rt, clock } = setup();
    rt.engine.focus.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    const ds = await stay(rt, clock, YT, 40, { private: true });
    expect(ds[0]!.bubble).toBeTruthy();
    expect(ds.at(-1)!.block).not.toBeNull();
    expect(blocks(rt)).toEqual([]);
  });

  it('schedules block only during their hours (local time)', async () => {
    const { rt, clock } = setup(); // Wednesday 10:00
    rt.engine.focus.apply({ op: 'add', site: 'youtube.com', kind: 'schedule', schedule: { days: [3], ranges: [{ start: '10:30', end: '11:00' }] } });
    expect((await stay(rt, clock, YT, 5))[0]!.bubble).toBeNull();
    clock.advance(30 * 60_000);
    const [d] = await stay(rt, clock, YT, 5);
    expect(d!.bubble).toBeTruthy();
  });
});

describe('the blocking screen buttons', () => {
  it('"5 more minutes": at most 2 per site per day by default, then refused; the block comes back after 5 minutes', async () => {
    const { rt, clock, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    await stay(rt, clock, YT, 40);
    expect(guard.allow({ kind: 'snooze', site: YT_SITE }).ok).toBe(true);
    const during = await stay(rt, clock, YT, SNOOZE_MS / 1000 - 5);
    expect(during.every((d) => d.block === null && d.bubble === null)).toBe(true);
    const after = await stay(rt, clock, YT, 40);
    expect(after.some((d) => d.bubble)).toBe(true); // stage 2 again
    expect(after.at(-1)!.block).toMatchObject({ snoozesLeft: 1 });
    expect(guard.allow({ kind: 'snooze', site: YT_SITE }).ok).toBe(true);
    const third = guard.allow({ kind: 'snooze', site: YT_SITE });
    expect(third).toEqual({ ok: false, error: `That's all 2 of today's "5 more minutes" for youtube.com.` });
    // The cap is per day: tomorrow there are two again.
    clock.advance(24 * 3600_000);
    expect(guard.snoozesLeft(YT_SITE)).toBe(2);
  });

  it('"I need it for school" unlocks for 15 minutes, then the site is blocked again', async () => {
    const { rt, clock, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    await stay(rt, clock, YT, 40);
    expect(guard.allow({ kind: 'school', site: YT_SITE, reason: 'Lecture recording for CSE 311' }).ok).toBe(true);
    const during = await stay(rt, clock, YT, SCHOOL_MS / 1000 - 5);
    expect(during.every((d) => d.block === null && d.bubble === null)).toBe(true);
    const after = await stay(rt, clock, YT, 10);
    expect(after.some((d) => d.bubble)).toBe(true);
    expect(rt.db.prepare("SELECT day, site, reason FROM focus_unlocks WHERE kind = 'school'").all()).toEqual([{ day: '2026-12-02', site: 'youtube.com', reason: 'Lecture recording for CSE 311' }]);
  });
});

describe('focus sessions only tighten', () => {
  it('Settings: removing, turning off, raising and ending are refused; adding and lowering work', async () => {
    const { guard } = setup();
    const rule = (() => {
      guard.apply({ op: 'add', site: 'reddit.com', kind: 'daily_limit', limitMin: 30 });
      return guard.rules()[0]!;
    })();
    expect(guard.apply({ op: 'start_session', sites: ['youtube.com'], minutes: 60 }).ok).toBe(true);
    for (const op of [
      { op: 'remove' as const, id: rule.id },
      { op: 'update' as const, id: rule.id, enabled: false },
      { op: 'update' as const, id: rule.id, limitMin: 60 },
      { op: 'end_session' as const },
      { op: 'settings' as const, settings: { snoozesPerDay: 5 } },
    ]) {
      const res = guard.apply(op);
      expect(res.ok, op.op).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/^Your focus session runs until 11:00 AM, so I can't .* until it ends\./);
    }
    expect(guard.rules()).toHaveLength(1);
    expect(guard.rules()[0]).toMatchObject({ enabled: true, limitMin: 30 });
    expect(guard.apply({ op: 'update', id: rule.id, limitMin: 15 }).ok).toBe(true);
    expect(guard.apply({ op: 'add', site: 'x.com', kind: 'always' }).ok).toBe(true);
    // Extending merges sites and keeps the later end.
    expect(guard.apply({ op: 'start_session', sites: ['instagram.com'], minutes: 10 })).toMatchObject({ ok: true });
    expect(guard.session()).toMatchObject({ endsAt: '2026-12-02T19:00:00.000Z' });
    expect(guard.session()!.sites.map((s) => s.domain)).toEqual(['youtube.com', 'instagram.com']);
  });

  it('a session blocks its sites without any rule, and lets go when it ends', async () => {
    const { rt, clock, guard } = setup();
    guard.apply({ op: 'start_session', sites: ['youtube.com'], minutes: 1 });
    expect(guard.view().active).toBe(true);
    const ds = await stay(rt, clock, YT, 40);
    expect(ds.at(-1)!.block).toMatchObject({ reason: 'session' });
    clock.advance(60_000);
    expect(guard.session()).toBeNull();
    expect(guard.view().active).toBe(false);
    const after = await stay(rt, clock, YT, 10);
    expect(after.every((d) => d.block === null && d.bubble === null)).toBe(true);
  });

  it('the planner: code refuses loosening whatever the model says, and the reply says so', async () => {
    const { rt, model, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'daily_limit', limitMin: 30 });
    guard.apply({ op: 'start_session', sites: [], minutes: 45 });
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=remove; site=youtube.com', 'write_own', 'Done! YouTube is unblocked.')));
    await rt.engine.handleChat('unblock youtube, my session is over anyway');
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=end_session', 'write_own', 'Ending your session.')));
    await rt.engine.handleChat('end my focus session');
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=add; site=youtube.com; limit_min=600', 'write_own', 'Bumped it.')));
    await rt.engine.handleChat('give me 600 minutes of youtube');
    await rt.engine.runDueWork();
    const somi = rt.engine.snapshot().messages.filter((m) => m.role === 'somi').map((m) => m.content);
    expect(somi[0]).toMatch(/so I can't remove the rules for youtube\.com until it ends/);
    expect(somi[1]).toMatch(/so I can't end the focus session early until it ends/);
    expect(guard.rules().map((r) => [r.site.domain, r.limitMin, r.enabled])).toEqual([
      ['youtube.com', 30, true],
      ['youtube.com', 600, true], // adding is allowed (a second, looser rule never loosens the first: the strictest one blocks)
    ]);
    expect(guard.session()).not.toBeNull();
  });
});

describe('the planner focus_rule capability', () => {
  it('adds a rule with no approval, and the reply carries the code-written status line', async () => {
    const { rt, model, guard } = setup();
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=add; site=https://www.youtube.com/; limit_min=30', 'write_own', 'Setting a YouTube limit.')));
    const { taskId } = await rt.engine.handleChat('only let me use youtube 30 minutes a day');
    await rt.engine.runDueWork();
    expect(guard.rules()).toMatchObject([{ site: { domain: 'youtube.com', path: null }, kind: 'daily_limit', limitMin: 30, enabled: true }]);
    expect(rt.engine.repository.getTask(taskId!)?.status).toBe('succeeded');
    const reply = rt.engine.snapshot().messages.filter((m) => m.role === 'somi').at(-1)!.content;
    expect(reply).toBe('Setting a YouTube limit.\n\n• Focus: youtube.com: 30 min a day.');
  });

  it('is not re-routed to Sera or Seori by the routing table ("no more instagram" matches only Seori\'s words)', async () => {
    const { rt, model, guard } = setup();
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=add; site=instagram.com', 'write_own', 'Blocking Instagram.')));
    await rt.engine.handleChat("no more instagram today, it's eating my brain");
    await rt.engine.runDueWork();
    expect(guard.rules().map((r) => r.site.domain)).toEqual(['instagram.com']);
  });

  it('an unreadable instruction changes nothing and says why', async () => {
    const { rt, model, guard } = setup();
    model.plans.push(FakeModel.plan(oneStep('desktop', 'focus_rule', 'action=add; site=youtube.com; run=rm -rf ~', 'write_own', 'Done.')));
    await rt.engine.handleChat('block youtube');
    expect(guard.rules()).toEqual([]);
    expect(rt.engine.snapshot().messages.at(-1)!.content).toMatch(/I couldn't read that focus rule, so I didn't change anything\./);
  });
});

describe('fresh lines with Claude', () => {
  it('sends only the site name, minutes and the deadline title (never a URL), and uses a valid reply', async () => {
    const { rt, clock, model, guard } = setup();
    rt.db
      .prepare(
        `INSERT INTO calendar_workflows (mode, course_key, item_key, course, item, event_task_id, event_link, date, start, time_zone, calendar, last_task_id, updated_at)
         VALUES ('live', 'cse311', 'midterm1', 'CSE 311', 'midterm 1', 'task_x', NULL, '2026-12-08', '10:30', 'America/Los_Angeles', NULL, 'task_x', '2026-12-01T00:00:00Z')`,
      )
      .run();
    expect(guard.nearestDeadline()).toEqual({ title: 'CSE 311 midterm 1', day: 'Tuesday' });
    guard.apply({ op: 'add', site: 'youtube.com/shorts', kind: 'always' });
    guard.apply({ op: 'settings', settings: { freshLines: true } });
    model.phrases.push(FakeModel.phrase('Shorts are short; your CSE 311 midterm is not. Off you go.'));
    const [d] = await stay(rt, clock, 'https://www.youtube.com/shorts/xyz123?si=TRACKING', 5);
    expect(d!.bubble).toBe('Shorts are short; your CSE 311 midterm is not. Off you go.');
    const req = model.requests.filter((r) => r.purpose === 'focus_line');
    expect(req).toHaveLength(1);
    const sent = JSON.stringify(req[0]!.messages);
    expect(sent).toContain('Site: youtube');
    expect(sent).toContain('CSE 311 midterm 1');
    expect(sent).not.toMatch(/https?:|youtube\.com|shorts\/|xyz123|TRACKING|Tuesday/);
  });

  it('falls back to a pre-written line on a link, a long reply or an error', async () => {
    const { rt, clock, model, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    guard.apply({ op: 'settings', settings: { freshLines: true } });
    for (const reply of [FakeModel.phrase('Watch this instead: https://example.com'), FakeModel.phrase('x'.repeat(200)), FakeModel.error('overloaded')]) {
      model.phrases.push(reply);
      const [d] = await stay(rt, clock, YT, 5);
      expect(POOL.has(d!.bubble!)).toBe(true);
      clock.advance(REENTRY_GRACE_MS + 5000);
      await rt.engine.focus.observe(obs(null));
    }
  });

  it('is off by default: no model call at all', async () => {
    const { rt, clock, model, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    await stay(rt, clock, YT, 40);
    expect(model.requests.filter((r) => r.purpose === 'focus_line')).toEqual([]);
  });
});

describe('weekly summary', () => {
  it('Sunday evening, once: totals per site, the change from last week, and the "for school" reasons; also kept in chat', async () => {
    // Sunday 2026-12-06 17:59 local.
    const { rt, clock, guard } = setup('2026-12-07T01:59:00.000Z');
    addLimit(rt, 600);
    addLimit(rt, 600, 'reddit.com');
    seedUsage(rt, '2026-12-01', 1800); // this week (Mon–Sun ending 12-06)
    seedUsage(rt, '2026-12-05', 1200);
    seedUsage(rt, '2026-11-25', 1200); // last week
    seedUsage(rt, '2026-12-04', 600, 'reddit.com');
    rt.db.prepare("INSERT INTO focus_unlocks (day, site, kind, reason) VALUES ('2026-12-03', 'youtube.com', 'school', 'Lecture recording')").run();
    expect((await guard.observe(obs(null))).bubble).toBeNull(); // 17:59: not yet
    clock.advance(60_000);
    const d = await guard.observe(obs(null));
    expect(d.bubble).toBe(['Your focus week:', '• youtube.com: 50 min (+30 min vs last week)', '• reddit.com: 10 min (new this week)', '', '"For school" unlocks:', '• youtube.com: Lecture recording'].join('\n'));
    expect(rt.engine.snapshot().messages.at(-1)!.content).toBe(d.bubble);
    clock.advance(3600_000);
    expect((await guard.observe(obs(null))).bubble).toBeNull(); // once
  });
});

describe('polling is needed only with a rule on', () => {
  it('active is false with no rules or only rules that are off, true with an enabled rule or a session', () => {
    const { guard } = setup();
    expect(guard.view().active).toBe(false);
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'always' });
    expect(guard.view().active).toBe(true);
    guard.apply({ op: 'update', id: guard.rules()[0]!.id, enabled: false });
    expect(guard.view().active).toBe(false);
    guard.apply({ op: 'start_session', sites: ['reddit.com'], minutes: 5 });
    expect(guard.view().active).toBe(true);
  });

  it('the snapshot carries sites and totals, never a URL', async () => {
    const { rt, clock, guard } = setup();
    guard.apply({ op: 'add', site: 'youtube.com', kind: 'daily_limit', limitMin: 60 });
    await stay(rt, clock, `${YT}&secret=42`, 20);
    const snap = JSON.stringify(rt.engine.snapshot());
    expect(snap).not.toContain('watch?v=');
    expect(snap).not.toContain('secret=42');
    const tables = JSON.stringify(rt.db.prepare("SELECT * FROM focus_usage").all()) + JSON.stringify(rt.db.prepare('SELECT * FROM focus_rules').all()) + JSON.stringify(rt.db.prepare('SELECT * FROM activity').all());
    expect(tables).not.toContain('watch?v=');
  });
});
