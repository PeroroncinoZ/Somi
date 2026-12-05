/**
 * Focus guard monitor (M9, D-074), main process, with a fake execFile: no
 * real browser, lsappinfo or osascript runs.
 */
import { describe, expect, it, vi } from 'vitest';
import { FocusMonitor, TICK_MS, FAST_TICK_MS, type ExecResult, type FocusMonitorDeps } from '../../src/main/focus/monitor';
import { BROWSER_SCRIPTS, osascriptArgs, parseTabRead } from '../../src/main/focus/browsers';
import { normalizeSite, type BlockView, type FocusDirective, type FocusObservation } from '../../src/shared/focus';

const CHROME = 'com.google.Chrome';
const YT = normalizeSite('youtube.com')!;
const BLOCK: BlockView = { site: YT, label: 'youtube.com', line: 'Close it.', reason: 'limit', snoozesLeft: 2 };
const ok = (stdout: string): ExecResult => ({ exitCode: 0, stdout, stderr: '', timedOut: false });

/** A fake Mac: which app is in front and what its active tab shows. */
class FakeMac {
  front: { bundleId: string; pid: number } | null = { bundleId: CHROME, pid: 500 };
  url = 'https://www.youtube.com/watch?v=1';
  mode = 'normal';
  bounds = '100,50,1300,850';
  /** URL the tab has by the time the close script runs (null → unchanged). */
  urlAtClose: string | null = null;
  denied = false;
  calls: { file: string; args: string[] }[] = [];
  closed: string[] = [];

  exec = async (file: string, args: string[]): Promise<ExecResult> => {
    this.calls.push({ file, args });
    if (file === '/usr/bin/lsappinfo' && args[0] === 'front') return ok(this.front ? 'ASN:0x0-0x1a2b3c:\n' : '[ NULL ]\n');
    if (file === '/usr/bin/lsappinfo') return ok(this.front ? `"CFBundleIdentifier"="${this.front.bundleId}"\n"pid"=${this.front.pid}\n` : '');
    if (file === '/usr/bin/osascript') {
      if (this.denied) return { exitCode: 1, stdout: '', stderr: 'execution error: Not authorized to send Apple events to Google Chrome. (-1743)', timedOut: false };
      const script = scriptOf(args);
      const argv = args.slice(script.length * 2);
      if (script === BROWSER_SCRIPTS[CHROME]!.read) return ok(`${this.url}\n${this.mode}\n${this.bounds}\n`);
      if (script === BROWSER_SCRIPTS[CHROME]!.close) {
        const now = this.urlAtClose ?? this.url;
        if (now === argv[0]) {
          this.closed.push(now);
          return ok('closed\n');
        }
        return ok('changed\n');
      }
    }
    return { exitCode: 1, stdout: '', stderr: 'unexpected', timedOut: false };
  };
}

/** Which fixed script these osascript arguments carry (by identity of its lines). */
function scriptOf(args: string[]): readonly string[] {
  const lines: string[] = [];
  for (let i = 0; i + 1 < args.length && args[i] === '-e'; i += 2) lines.push(args[i + 1]!);
  for (const s of Object.values(BROWSER_SCRIPTS)) {
    if (s.read.length === lines.length && s.read.every((l, i) => l === lines[i])) return s.read;
    if (s.close.length === lines.length && s.close.every((l, i) => l === lines[i])) return s.close;
  }
  return lines;
}

function setup(over: Partial<FocusMonitorDeps> = {}, decide: (obs: FocusObservation) => FocusDirective = (obs) => ({ bubble: null, speak: null, block: obs.url?.includes('youtube.com') ? BLOCK : null })) {
  const mac = new FakeMac();
  const timers: { fn: () => void; ms: number }[] = [];
  let now = 1_000_000;
  const observed: FocusObservation[] = [];
  const shown: (object | null)[] = [];
  const deps: FocusMonitorDeps = {
    exec: (f, a) => mac.exec(f, a),
    idleState: () => 'active',
    ownPid: 999,
    hidden: () => false,
    observe: async (obs) => {
      observed.push(obs);
      return decide(obs);
    },
    allow: vi.fn(async () => ({ ok: true as const, message: 'ok' })),
    bubble: vi.fn(),
    speak: vi.fn(),
    showBlock: vi.fn((_v, b) => void shown.push(b)),
    hideBlock: vi.fn(() => void shown.push(null)),
    blockFocused: () => false,
    onStatus: vi.fn(),
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
    ...over,
  };
  const m = new FocusMonitor(deps);
  return { m, mac, deps, timers, observed, shown, advance: (ms: number) => (now += ms) };
}

describe('FocusMonitor', () => {
  it('does not poll (or run anything) while no rule is on', async () => {
    const s = setup();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.timers).toHaveLength(0);
    expect(s.mac.calls).toHaveLength(0);
    s.m.setActive(true);
    expect(s.timers).toHaveLength(1);
    s.m.setActive(false);
    expect(s.timers).toHaveLength(0);
    expect(s.m.status.polling).toBe(false);
  });

  it('polls every 5 s, and every 1 s while the blocking screen is up', async () => {
    const s = setup({}, () => ({ bubble: null, speak: null, block: null }));
    s.m.setActive(true);
    s.timers.shift()!.fn();
    await vi.waitFor(() => expect(s.timers).toHaveLength(1));
    expect(s.timers[0]!.ms).toBe(TICK_MS);

    const b = setup();
    b.m.setActive(true);
    b.timers.shift()!.fn();
    await vi.waitFor(() => expect(b.timers).toHaveLength(1));
    expect(b.timers[0]!.ms).toBe(FAST_TICK_MS);
  });

  it('reads the URL only from a supported browser in front; other apps send no URL and run no script', async () => {
    const s = setup();
    s.m.setActive(true);
    s.mac.front = { bundleId: 'com.apple.Safari', pid: 600 };
    await s.m.tick();
    s.mac.front = { bundleId: 'com.microsoft.VSCode', pid: 601 };
    await s.m.tick();
    s.mac.front = null;
    await s.m.tick();
    expect(s.observed.map((o) => o.url)).toEqual([null, null, null]);
    expect(s.mac.calls.some((c) => c.file === '/usr/bin/osascript')).toBe(false);
    s.mac.front = { bundleId: CHROME, pid: 500 };
    await s.m.tick();
    expect(s.observed.at(-1)).toEqual({ url: 'https://www.youtube.com/watch?v=1', private: false, idle: false, hidden: false });
  });

  it('shows the blocking screen over the browser window, and hides it on a tab change or an app change', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    expect(s.deps.showBlock).toHaveBeenCalledWith(BLOCK, { x: 100, y: 50, width: 1200, height: 800 });
    expect(s.m.currentBlock).toEqual(BLOCK);

    s.mac.url = 'https://docs.google.com/document/d/x';
    await s.m.tick();
    expect(s.deps.hideBlock).toHaveBeenCalledTimes(1);
    expect(s.m.currentBlock).toBeNull();

    s.mac.url = 'https://www.youtube.com/';
    await s.m.tick();
    expect(s.m.currentBlock).not.toBeNull();
    s.mac.front = { bundleId: 'com.apple.Terminal', pid: 700 };
    await s.m.tick();
    expect(s.deps.hideBlock).toHaveBeenCalledTimes(2);
    expect(s.m.currentBlock).toBeNull();
  });

  it('typing a "for school" reason (Somi in front, block focused) keeps the screen as it is', async () => {
    let focused = false;
    const s = setup({ blockFocused: () => focused });
    s.m.setActive(true);
    await s.m.tick();
    focused = true;
    s.mac.front = { bundleId: 'dev.somi.companion', pid: 999 };
    const before = s.observed.length;
    await s.m.tick();
    expect(s.observed.length).toBe(before);
    expect(s.m.currentBlock).not.toBeNull();
  });

  it('reports private windows, idle, a locked screen and sleep', async () => {
    let idle: 'active' | 'idle' | 'locked' = 'active';
    const s = setup({ idleState: () => idle });
    s.m.setActive(true);
    s.mac.mode = 'incognito';
    await s.m.tick();
    expect(s.observed.at(-1)).toMatchObject({ private: true, idle: false });
    idle = 'idle';
    await s.m.tick();
    expect(s.observed.at(-1)!.idle).toBe(true);
    idle = 'locked';
    await s.m.tick();
    expect(s.observed.at(-1)!.idle).toBe(true);
    idle = 'active';
    s.m.setSystem('suspend');
    await s.m.tick();
    expect(s.observed.at(-1)!.idle).toBe(true);
    s.m.setSystem('resume');
    await s.m.tick();
    expect(s.observed.at(-1)!.idle).toBe(false);
  });

  it('Automation denied: explains where to allow it, keeps going without the URL, and retries only once a minute', async () => {
    const s = setup();
    s.m.setActive(true);
    s.mac.denied = true;
    await s.m.tick();
    expect(s.m.status.browsers[CHROME]).toBe('denied');
    expect(s.m.status.note).toMatch(/System Settings → Privacy & Security → Automation → Somi → Google Chrome/);
    expect(s.observed.at(-1)!.url).toBeNull();
    const scripts = () => s.mac.calls.filter((c) => c.file === '/usr/bin/osascript').length;
    const n = scripts();
    s.advance(30_000);
    await s.m.tick();
    expect(scripts()).toBe(n);
    s.advance(31_000);
    s.mac.denied = false;
    await s.m.tick();
    expect(scripts()).toBe(n + 1);
    expect(s.m.status.browsers[CHROME]).toBe('ok');
    expect(s.m.status.note).toBeNull();
  });

  it('Close tab closes the blocked tab, passing its URL only as argv to the fixed script', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    const res = await s.m.closeTab();
    expect(res.ok).toBe(true);
    expect(s.mac.closed).toEqual(['https://www.youtube.com/watch?v=1']);
    const close = s.mac.calls.find((c) => c.file === '/usr/bin/osascript' && scriptOf(c.args) === BROWSER_SCRIPTS[CHROME]!.close)!;
    expect(close.args).toEqual(osascriptArgs(BROWSER_SCRIPTS[CHROME]!.close, ['https://www.youtube.com/watch?v=1']));
    // No script line ever contains the URL.
    for (const c of s.mac.calls.filter((x) => x.file === '/usr/bin/osascript')) {
      const lines = c.args.filter((_a, i) => c.args[i - 1] === '-e');
      expect(lines.join('\n')).not.toContain('youtube');
    }
  });

  it('Close tab does nothing when the tab already moved to an allowed site', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    s.mac.url = 'https://canvas.uw.edu/courses/1';
    const res = await s.m.closeTab();
    expect(res).toEqual({ ok: false, message: 'That tab already moved on, so I left it open.' });
    expect(s.mac.calls.some((c) => scriptOf(c.args) === BROWSER_SCRIPTS[CHROME]!.close)).toBe(false);
    expect(s.mac.closed).toEqual([]);
  });

  it('Close tab does nothing when the URL changes between the check and the close', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    s.mac.urlAtClose = 'https://www.youtube.com/watch?v=2';
    const res = await s.m.closeTab();
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/changed/);
    expect(s.mac.closed).toEqual([]);
  });

  it('Close tab does nothing when another app is in front', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    s.mac.front = { bundleId: 'com.apple.Notes', pid: 800 };
    expect((await s.m.closeTab()).ok).toBe(false);
    expect(s.mac.closed).toEqual([]);
  });

  it('every script is fixed text; the read script never receives arguments', async () => {
    const s = setup();
    s.m.setActive(true);
    await s.m.tick();
    const read = s.mac.calls.find((c) => c.file === '/usr/bin/osascript')!;
    expect(read.args).toEqual(osascriptArgs(BROWSER_SCRIPTS[CHROME]!.read));
    for (const [id, scripts] of Object.entries(BROWSER_SCRIPTS)) {
      expect(Object.isFrozen(scripts.read) && Object.isFrozen(scripts.close)).toBe(true);
      // The close script itself refuses a tab whose URL changed (case-sensitive), so a race can't close the wrong tab.
      expect(scripts.close.join('\n')).toMatch(/considering case\nif \(\(URL of t\) as text\) is \(item 1 of argv\) then\nclose t\nreturn "closed"\nend if\nend considering\nreturn "changed"/);
      for (const line of [...scripts.read, ...scripts.close]) {
        expect(line).not.toMatch(/do shell script|run script|open location/i);
        if (line.includes('application id')) expect(line).toContain(`"${id}"`);
      }
    }
  });
});

describe('parseTabRead', () => {
  it('reads URL, private mode and bounds', () => {
    expect(parseTabRead('https://a.com/\nincognito\n0,25,1440,900\n')).toEqual({ url: 'https://a.com/', private: true, bounds: { x: 0, y: 25, width: 1440, height: 875 } });
    expect(parseTabRead('https://a.com/\nnormal\n\n')).toEqual({ url: 'https://a.com/', private: false, bounds: null });
    expect(parseTabRead('https://a.com/\nnormal\n-1920,0,0,1080')).toMatchObject({ bounds: { x: -1920, y: 0, width: 1920, height: 1080 } }); // a display left of the main one
  });
  it('ignores non-web tabs and empty output', () => {
    expect(parseTabRead('')).toBeNull();
    expect(parseTabRead('chrome://newtab/\nnormal\n0,0,10,10')).toBeNull();
  });
});
