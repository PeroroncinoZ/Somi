import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import { createRuntime, type Runtime } from '../../src/runtime/runtime';
import { FakeGoogle } from '../fake-google';
import { FakeModel, oneStep } from '../fake-model';
import { FakeDesktop, PACING, drain, seqBytes, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

function setup(mode: 'demo' | 'live' = 'demo') {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const clock = new ManualClock('2026-12-03T18:00:00.000Z');
  const desktop = new FakeDesktop();
  const model = new FakeModel();
  const rt = createRuntime({
    dataDir: dir, clock, ids: sequentialIds(), desktop, google: new FakeGoogle(), model: mode === 'live' ? model : undefined, mode, pacing: PACING,
    autoSchedule: false, random: () => 0.5, randomBytes: seqBytes(),
  });
  rt.engine.start();
  cleanups.push(() => void rt.close());
  return { rt, clock, desktop, model };
}

const lastSomi = (rt: Runtime) => rt.engine.snapshot().messages.filter((m) => m.role === 'somi').at(-1)!.content;

describe('open any installed app (fixed commands, no model)', () => {
  it('resolves exact names and aliases to the scanned bundle', async () => {
    const s = setup();
    await s.rt.engine.handleChat('open vs code');
    await s.rt.engine.handleChat('launch System Settings');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls).toEqual([
      { tool: 'open_app', app: { name: 'Visual Studio Code', bundleId: 'com.microsoft.VSCode', path: '/Applications/Visual Studio Code.app' } },
      { tool: 'open_app', app: { name: 'System Settings', bundleId: 'com.apple.systempreferences', path: '/System/Applications/System Settings.app' } },
    ]);
  });

  it('asks which one when several match, and says so when nothing does', async () => {
    const s = setup();
    await s.rt.engine.handleChat('open microsoft');
    expect(lastSomi(s.rt)).toBe('Which one did you mean: Microsoft Edge, Microsoft Word or Microsoft Excel?');
    await s.rt.engine.handleChat('open Photoshop');
    expect(lastSomi(s.rt)).toMatch(/couldn't find an app called "Photoshop"/);
    expect(s.rt.engine.snapshot().tasks).toHaveLength(0);
    expect(s.desktop.calls).toHaveLength(0);
  });
});

describe('private windows', () => {
  it('opens one with the browser flag, and keeps the URL out of the log, board, journal and stored step', async () => {
    const s = setup();
    await s.rt.engine.handleChat('open a private window with secret-site.example.com in chrome');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls).toEqual([
      { tool: 'open_private', browser: { name: 'Google Chrome', bundleId: 'com.google.Chrome', path: '/Applications/Google Chrome.app' }, url: 'https://secret-site.example.com/' },
    ]);
    const task = s.rt.engine.snapshot().tasks[0]!;
    expect(task.status).toBe('succeeded');
    expect(task.title).toBe('Open a private window in Google Chrome');

    const dump = (sql: string) => JSON.stringify(s.rt.db.prepare(sql).all());
    for (const table of ['activity', 'effects', 'steps']) expect(dump(`SELECT * FROM ${table}`)).not.toContain('secret-site');
    expect(dump('SELECT id, kind, title, status, status_reason, output_json FROM tasks')).not.toContain('secret-site');
    expect(JSON.stringify(s.rt.engine.snapshot().tasks)).not.toContain('secret-site.example.com/'); // board and Tasks view
    expect(lastSomi(s.rt)).not.toContain('secret-site');
    // The chat keeps what the user typed, as for any message.
    expect(s.rt.engine.snapshot().messages.find((m) => m.role === 'user')!.content).toContain('secret-site.example.com');
  });

  it('a blank private window in the default browser, or Settings’ browser', async () => {
    const s = setup();
    s.desktop.defaultBrowser = 'Firefox';
    await s.rt.engine.handleChat('open an incognito window');
    s.rt.engine.updatePreferences({ preferredBrowser: 'Brave Browser' });
    await s.rt.engine.handleChat('private window');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls.map((c) => c.tool === 'open_private' && [c.browser.name, c.url])).toEqual([
      ['Firefox', null],
      ['Brave Browser', null],
    ]);
  });

  it('Safari: says private windows are not supported, offers a normal window, launches nothing', async () => {
    const s = setup();
    await s.rt.engine.handleChat('open example.com in incognito in Safari');
    expect(lastSomi(s.rt)).toBe('I can\'t open a private window in Safari; it doesn\'t support that from Somi. Want a normal window instead? Say "open example.com in Safari".');
    await s.rt.engine.handleChat('open example.com in Safari');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls).toEqual([{ tool: 'open_url_in', browser: { name: 'Safari', bundleId: 'com.apple.Safari', path: '/Applications/Safari.app' }, url: 'https://example.com/' }]);
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'https://me:pw@example.com'])('rejects %s before any task exists', async (url) => {
    const s = setup();
    await s.rt.engine.handleChat(`open a private window with ${url}`);
    expect(s.rt.engine.snapshot().tasks).toHaveLength(0);
    expect(s.desktop.calls).toHaveLength(0);
  });
});

describe('the model planner routes desktop powers to Somi itself', () => {
  it('open_private from the model: default browser when none is named, no approval card', async () => {
    const s = setup('live');
    s.desktop.defaultBrowser = 'Google Chrome';
    s.model.plans.push(FakeModel.plan(oneStep('desktop', 'open_private', 'url=https://example.com; browser=', 'read', 'Going incognito.')));
    await s.rt.engine.handleChat("look up example.com but don't save it in my history");
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls).toEqual([{ tool: 'open_private', browser: expect.objectContaining({ name: 'Google Chrome' }), url: 'https://example.com/' }]);
  });

  it('open_url_in and open_app from the model; an ambiguous app becomes a question', async () => {
    const s = setup('live');
    s.model.plans.push(FakeModel.plan(oneStep('desktop', 'open_url_in', 'url=example.com; browser=Firefox')));
    await s.rt.engine.handleChat('open example.com in firefox');
    s.model.plans.push(FakeModel.plan(oneStep('desktop', 'open_app', 'Microsoft')));
    await s.rt.engine.handleChat('open microsoft');
    expect(lastSomi(s.rt)).toContain('Which one did you mean: Microsoft Edge, Microsoft Word or Microsoft Excel?');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls.map((c) => c.tool)).toEqual(['open_url_in']);
  });

  it('a model-raised tier is never lowered: a private window it flags is not opened automatically', async () => {
    const s = setup('live');
    s.model.plans.push(FakeModel.plan(oneStep('desktop', 'open_private', 'url=https://example.com; browser=Firefox', 'write_external')));
    await s.rt.engine.handleChat('open example.com privately in firefox');
    await drain(s.rt, s.clock, { maxMs: 2000 });
    expect(s.desktop.calls).toHaveLength(0);
    expect(lastSomi(s.rt)).toMatch(/confirm that one yourself/);
  });
});
