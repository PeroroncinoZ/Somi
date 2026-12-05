/// <reference lib="dom" />
/**
 * GUI smoke tests against the built Electron app (run `npm run test:e2e`).
 * Each launch uses an isolated temporary data directory and dry-run desktop
 * tools. These exercise real windows on the host; they need a desktop session.
 */
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/storage/database';
import { DEFAULT_ROUTING_RULES } from '../../src/shared/routing';
import type {} from '../../src/preload/api'; // window.somi typings

const ROOT = resolve(__dirname, '../..');
const ELECTRON = join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// A test that fails before quit() used to leave its forced-demo Somi running on the
// user's desktop, where it was mistaken for the installed app (2026-12-03).
const running = new Set<ElectronApplication>();
afterEach(() => {
  for (const a of running) {
    const p = a.process();
    if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
  }
  running.clear();
});

function newDataDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'somi-e2e-'));
  dirs.push(d);
  return d;
}

interface Launched {
  app: ElectronApplication;
  chat: Page;
  companion: Page | null;
  logs: string[];
}

async function launch(dataDir: string, extraEnv: Record<string, string> = {}): Promise<Launched> {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [ROOT],
    cwd: ROOT,
    env: { ...process.env, SOMI_DATA_DIR: dataDir, SOMI_DESKTOP_DRY_RUN: '1', SOMI_FORCE_DEMO: '1', ...extraEnv } as Record<string, string>,
  });
  running.add(app);
  const logs: string[] = [];
  app.process().stdout?.on('data', (b: Buffer) => logs.push(b.toString()));
  app.process().stderr?.on('data', (b: Buffer) => logs.push(b.toString()));
  const byView = async (view: string) => {
    for (let i = 0; i < 100; i++) {
      const page = app.windows().find((w) => w.url().includes(`view=${view}`));
      if (page) return page;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no ${view} window`);
  };
  const chat = await byView('chat');
  await chat.waitForLoadState('domcontentloaded');
  // The companion window is created lazily; it does not exist when launched in Hidden mode.
  const prefsHidden = await chat.evaluate(async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await window.somi.getState()) as { ok: boolean; value: { snapshot: { preferences: { displayMode: string } } | null } };
      if (r.ok && r.value.snapshot) return r.value.snapshot.preferences.displayMode === 'hidden';
      await new Promise((res) => setTimeout(res, 100));
    }
    return false;
  });
  const companion = prefsHidden ? null : await byView('companion');
  return { app, chat, companion, logs };
}

type Snapshot = { mode: string; tasks: { id: string; status: string; receipts: { mode: string }[] }[]; messages: { role: string; content: string }[]; characterState: string; preferences: { displayMode: string; shortcut: string } };
type State = { snapshot: Snapshot | null; shell: { shortcut: { accelerator: string; registered: boolean; error: string | null }; runtimeAvailable: boolean } };

async function state(page: Page): Promise<State> {
  const res = (await page.evaluate(() => window.somi.getState())) as { ok: boolean; value: State };
  return res.value;
}

async function waitFor<T>(fn: () => Promise<T>, pred: (v: T) => boolean, timeoutMs = 40_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: T = await fn();
  while (Date.now() < end) {
    last = await fn();
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out; last value: ${JSON.stringify(last).slice(0, 500)}`);
}

async function quit(app: ElectronApplication): Promise<void> {
  const closed = new Promise<void>((r) => app.process().once('exit', () => r()));
  await app.evaluate(({ app: a }) => a.quit());
  await closed;
  running.delete(app);
}

function seedPref(dataDir: string, key: string, value: unknown): void {
  const db = openDatabase(join(dataDir, 'somi.db'));
  db.prepare(`INSERT OR REPLACE INTO preferences (key, value_json, updated_at) VALUES (?, ?, ?)`).run(key, JSON.stringify(value), new Date().toISOString());
  db.close();
}

function seedShortcut(dataDir: string, accelerator: string): void {
  const db = openDatabase(join(dataDir, 'somi.db'));
  db.prepare(`INSERT INTO preferences (key, value_json, updated_at) VALUES ('shortcut', ?, ?)`).run(JSON.stringify(accelerator), new Date().toISOString());
  db.close();
}

describe('Somi desktop shell (built app)', () => {
  it('demo launches without credentials, survives hide/close, and resumes after quit', async () => {
    const dataDir = newDataDir();
    let { app, chat, companion, logs } = await launch(dataDir);
    if (!companion) throw new Error('companion window expected on first launch');
    const comp = companion;

    await expect.poll(() => chat.getByTestId('demo-indicator').textContent()).toBe('Demo mode — no external actions');
    await waitFor(() => state(chat), (s) => s.shell.runtimeAvailable && s.snapshot !== null);

    // Chat → task
    await chat.getByTestId('chat-input').fill('Show a demo exam task');
    await chat.getByTestId('chat-send').click();
    await waitFor(() => state(chat), (s) => s.snapshot!.tasks.length === 1);
    // The face (art or vector fallback) follows the derived character state.
    await expect.poll(() => comp.getByTestId('face').getAttribute('data-state'), { timeout: 10_000 }).toMatch(/working|waiting|planning/);

    // Hide the companion and close chat; the runtime keeps going.
    await chat.evaluate(() => window.somi.setDisplayMode('hidden'));
    const companionVisible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=companion'))?.isVisible());
    expect(companionVisible).toBe(false);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=chat'))?.close());
    const chatState = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=chat'));
      return { exists: Boolean(w), visible: w?.isVisible() };
    });
    expect(chatState).toEqual({ exists: true, visible: false });

    const done = await waitFor(() => state(comp), (s) => s.snapshot!.tasks[0]!.status === 'succeeded');
    expect(done.snapshot!.tasks[0]!.receipts[0]!.mode).toBe('demo');
    expect(done.snapshot!.preferences.displayMode).toBe('hidden');
    // Hidden stays hidden: the completion is a chat notice, never a callout banner.
    const calloutVisible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('view=callout') && w.isVisible()));
    expect(calloutVisible).toBe(false);
    expect((done.shell as unknown as { notices: unknown[] }).notices).toHaveLength(1);

    // Start another task, quit while it waits for the simulated reply.
    await comp.evaluate(() => window.somi.sendChat('Show a demo exam task'));
    await waitFor(() => state(comp), (s) => s.snapshot!.tasks[0]!.status === 'waiting_external');
    await quit(app);
    expect(logs.join('')).not.toMatch(/blocked network request/);

    const db = new DatabaseSync(join(dataDir, 'somi.db'), { readOnly: true });
    const rows = db.prepare('SELECT status FROM tasks ORDER BY created_at').all() as { status: string }[];
    db.close();
    expect(rows.map((r) => r.status)).toEqual(['succeeded', 'waiting_external']);

    // Relaunch: history is intact and the pending task resumes to completion.
    ({ app, chat, companion, logs } = await launch(dataDir));
    expect(companion).toBeNull(); // Hidden mode persisted: no companion window
    const resumed = await waitFor(() => state(chat), (s) => s.snapshot !== null && s.snapshot.tasks.every((t) => t.status === 'succeeded'));
    expect(resumed.snapshot!.tasks).toHaveLength(2);
    expect(resumed.snapshot!.messages.filter((m) => m.role === 'user')).toHaveLength(2);
    expect(resumed.snapshot!.preferences.displayMode).toBe('hidden');
    await chat.getByTestId('tab-tasks').click();
    await expect.poll(() => chat.getByTestId('demo-receipt').count()).toBe(2);
    await quit(app);
    expect(logs.join('')).not.toMatch(/blocked network request/);
  });

  it('a finished task is called out once, without focus, and the callout opens that task', async () => {
    const dataDir = newDataDir();
    const { app, chat } = await launch(dataDir);
    await waitFor(() => state(chat), (s) => s.shell.runtimeAvailable && s.snapshot !== null);
    await chat.getByTestId('chat-input').fill('Show a demo exam task');
    await chat.getByTestId('chat-send').click();
    // The control board shows the demo task on Somi's core (built-in workers), not on Seori or Sera.
    await chat.getByTestId('tab-agents').click();
    await expect.poll(() => chat.getByTestId('agent-core').getAttribute('data-on-task'), { timeout: 10_000 }).toBe('true');
    expect(await chat.getByTestId('agent-seori').getAttribute('data-on-task')).toBe('false');
    expect(await chat.getByTestId('agent-sera').getAttribute('data-on-task')).toBe('false');
    const done = await waitFor(() => state(chat), (s) => s.snapshot!.tasks[0]?.status === 'succeeded');
    const taskId = done.snapshot!.tasks[0]!.id;

    let callout: Page | undefined;
    for (let i = 0; i < 50 && !callout; i++) {
      callout = app.windows().find((w) => w.url().includes('view=callout'));
      if (!callout) await new Promise((r) => setTimeout(r, 100));
    }
    if (!callout) throw new Error('no callout window');
    const banner = callout.getByTestId('callout');
    await expect.poll(() => banner.getAttribute('data-kind')).toBe('done');
    expect(await banner.getAttribute('data-task-id')).toBe(taskId);
    const win = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=callout'))!;
      return { visible: w.isVisible(), focusable: w.isFocusable(), focused: w.isFocused() };
    });
    expect(win).toEqual({ visible: true, focusable: false, focused: false });

    // Once per event: later snapshots (the task list keeps publishing) add no second notice.
    await new Promise((r) => setTimeout(r, 1500));
    const notices = ((await state(chat)).shell as unknown as { notices: { taskId: string; kind: string }[] }).notices;
    expect(notices).toEqual([expect.objectContaining({ taskId, kind: 'done' })]);

    await callout.getByTestId('callout-open').click();
    await expect.poll(() => chat.locator('[data-testid=task][data-focused=true]').getAttribute('data-task-id')).toBe(taskId);
    expect(await chat.getByTestId('tab-tasks').getAttribute('aria-selected')).toBe('true');
    const after = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=callout'))!.isVisible());
    expect(after).toBe(false);
    await waitFor(() => state(chat), (s) => (s.shell as unknown as { notices: unknown[] }).notices.length === 0);
    await quit(app);
  });

  it('companion: drag moves it, Compact peeks from the edge, Reduce Motion and Box apply', async () => {
    const dataDir = newDataDir();
    const { app, chat, companion } = await launch(dataDir);
    if (!companion) throw new Error('companion window expected');
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    const bounds = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=companion'))!.getBounds());
    const drag = (pts: [string, number, number][]) =>
      companion.evaluate(async (list) => {
        let last: unknown = null;
        for (const [phase, x, y] of list) last = await window.somi.companionDrag(phase as 'start' | 'move' | 'end', x, y);
        return last as { ok: boolean; value: { moved: boolean } };
      }, pts);

    // The default look is the free-standing character.
    // (after the launch greeting, which briefly replaces the figure)
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-pose'), { timeout: 8_000 }).toMatch(/stand|vector/);
    const b0 = await bounds();
    expect(b0.width).toBe(260);
    // With the local art, the standing figure is a puppet rig that acts on its own while idle.
    if ((await companion.getByTestId('face').getAttribute('data-art')) === 'image') {
      await expect.poll(() => companion.locator('.rig').getAttribute('data-action'), { timeout: 9_000 }).toMatch(/look|wave|glitch|hop|stretch|spark|claw|flicker/);
    }
    // A press without movement is a click, not a drag.
    expect((await drag([['start', 600, 600], ['end', 601, 601]])).value.moved).toBe(false);
    expect(await bounds()).toEqual(b0);
    // Dragging moves the window by the pointer delta.
    expect((await drag([['start', 600, 600], ['move', 560, 580], ['end', 500, 540]])).value.moved).toBe(true);
    const b1 = await bounds();
    expect([b1.x - b0.x, b1.y - b0.y]).toEqual([-100, -60]);

    // Double-click: Somi leaps to the nearest edge and peeks; double-click the peek to jump back.
    await companion.getByTestId('face').dblclick({ force: true }); // Somi never holds still, so skip the stability wait
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-peek'), { timeout: 5_000 }).toMatch(/left|right/);
    expect((await state(chat)).snapshot!.preferences.displayMode).toBe('compact');
    const jumped = await bounds();
    const jumpArea = await app.evaluate(({ screen }, b) => screen.getDisplayMatching(b).workArea, jumped);
    expect(jumped.width).toBe(120);
    expect(jumped.x === jumpArea.x || jumped.x + jumped.width === jumpArea.x + jumpArea.width).toBe(true);
    await companion.getByTestId('face').dblclick({ force: true }); // Somi never holds still, so skip the stability wait
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-peek'), { timeout: 5_000 }).toBeNull();
    expect(await bounds()).toEqual(b1); // back where it jumped from

    // Compact: a small peek flush against a screen edge, showing only the head.
    await chat.evaluate(() => window.somi.setDisplayMode('compact'));
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-peek')).toMatch(/left|right/);
    const peek = await bounds();
    const area = await app.evaluate(({ screen }, b) => screen.getDisplayMatching(b).workArea, peek);
    expect(peek.width).toBe(120);
    expect(peek.x === area.x || peek.x + peek.width === area.x + area.width).toBe(true);
    // Back to Companion: the character returns where it was.
    await chat.evaluate(() => window.somi.setDisplayMode('companion'));
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-peek')).toBeNull();
    expect(await bounds()).toEqual(b1);

    // In-app Reduce Motion: still pose, and the page turns every animation off.
    await chat.evaluate(() => window.somi.updatePreferences({ reduceMotion: true }));
    await expect.poll(() => companion.evaluate(() => document.documentElement.dataset.motion)).toBe('reduced');
    await expect.poll(() => companion.getByTestId('face').getAttribute('data-motion')).toBe('none');
    if (await companion.locator('.rig').count()) {
      await new Promise((r) => setTimeout(r, 6_000)); // longer than the first idle-action delay
      expect(await companion.locator('.rig').getAttribute('data-action')).toBe('');
    }
    const animating = await companion.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
    expect(animating).toBe(0);

    // Box look: the framed face card.
    await chat.evaluate(() => window.somi.updatePreferences({ companionStyle: 'box' }));
    await expect.poll(() => companion.locator('.face-card[data-testid=face]').count()).toBe(1);
    expect((await bounds()).width).toBe(200);
    await quit(app);
  });

  it('shortcut registration failure is visible and recoverable', async () => {
    const accelerator = 'CommandOrControl+Alt+Shift+F19';
    const dataDir = newDataDir();
    seedShortcut(dataDir, accelerator);

    // The accelerator is already taken when Somi tries to register it.
    const { app, chat } = await launch(dataDir, { SOMI_E2E_OCCUPY_SHORTCUT: accelerator });
    const failed = await waitFor(() => state(chat), (s) => s.snapshot !== null && s.shell.shortcut.error !== null);
    expect(failed.shell.shortcut.registered).toBe(false);
    await expect.poll(() => chat.getByTestId('shortcut-alert').isVisible()).toBe(true);
    // Menu bar and chat remain usable without a shortcut.
    expect(failed.shell.runtimeAvailable).toBe(true);

    // Recover by choosing another shortcut in Settings; it is persisted.
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('shortcut-input').fill('CommandOrControl+Alt+Shift+F18');
    await chat.getByTestId('shortcut-apply').click();
    const fixed = await waitFor(() => state(chat), (s) => s.shell.shortcut.registered && s.snapshot!.preferences.shortcut === 'CommandOrControl+Alt+Shift+F18');
    expect(fixed.shell.shortcut).toEqual({ accelerator: 'CommandOrControl+Alt+Shift+F18', registered: true, error: null });
    await expect.poll(() => chat.getByTestId('shortcut-status').textContent()).toBe('Active: CommandOrControl+Alt+Shift+F18');
    await quit(app);
  });

  it('live mode without credentials is truthful and sends nothing', async () => {
    const dataDir = newDataDir();
    seedPref(dataDir, 'liveMode', true);
    const env = { SOMI_FORCE_DEMO: '' };
    const { app, chat } = await launch(dataDir, env);
    const s = await waitFor(() => state(chat), (x) => x.snapshot !== null);
    expect(s.snapshot!.mode).toBe('live');
    await expect.poll(() => chat.getByTestId('live-indicator').isVisible()).toBe(true);
    const shell = (s.shell as unknown as { google: { connected: boolean; clientConfigured: boolean } }).google;
    expect(shell).toMatchObject({ connected: false, clientConfigured: false });

    await chat.getByTestId('chat-input').fill('Test Muse connection');
    await chat.getByTestId('chat-send').click();
    const after = await waitFor(() => state(chat), (x) => x.snapshot!.messages.length >= 2);
    expect(after.snapshot!.tasks).toHaveLength(0);
    expect(after.snapshot!.messages.at(-1)!.content).toMatch(/Muse is not set up yet/);

    await chat.getByTestId('chat-input').fill('Test Instinct connection');
    await chat.getByTestId('chat-send').click();
    const afterInstinct = await waitFor(() => state(chat), (x) => x.snapshot!.messages.length >= 4);
    expect(afterInstinct.snapshot!.tasks).toHaveLength(0);
    expect(afterInstinct.snapshot!.messages.at(-1)!.content).toMatch(/Instinct is not set up yet/);

    await chat.getByTestId('tab-settings').click();
    // Settings is grouped behind a bar (General is first); each group shows only its own sections.
    expect(await chat.getByTestId('settings').getByRole('tab').allTextContents()).toEqual(['General', 'Connections', 'Sera & Seori', 'Voice', 'Automation', 'Focus', 'Desktop', 'Data & privacy']);
    expect(await chat.getByTestId('settings-nav-general').getAttribute('aria-selected')).toBe('true');
    expect(await chat.getByTestId('google-status').count()).toBe(0);
    await chat.getByTestId('settings-nav-connections').click();
    await expect.poll(() => chat.getByTestId('google-status').textContent()).toMatch(/not imported.*not connected/);
    // iMessage is the default doorbell (D-066); without a handle tasks fall back to the manual doorbell.
    await chat.getByTestId('settings-nav-agents').click();
    await expect.poll(() => chat.getByTestId('instinct-doorbell').inputValue()).toBe('imessage');
    if (process.env.SOMI_E2E_SHOTS) await chat.screenshot({ path: join(process.env.SOMI_E2E_SHOTS, 'settings-agents.png') });
    await chat.getByTestId('settings-nav-desktop').click();
    // Spotify (D-065): nothing stored, nothing claimed; a malformed Client ID is refused and nothing is saved.
    const spotify = () => (s.shell as unknown as { spotify: { clientConfigured: boolean; connected: boolean } }).spotify;
    expect(spotify()).toMatchObject({ clientConfigured: false, connected: false });
    await expect.poll(() => chat.getByTestId('spotify-status').textContent()).toMatch(/not installed|Unconfigured/);
    await chat.getByTestId('spotify-client-id').fill('not-a-client-id');
    await chat.getByTestId('spotify-settings').getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => chat.getByTestId('spotify-settings').getByRole('status').textContent()).toMatch(/32 letters/);
    expect(((await state(chat)).shell as unknown as { spotify: { clientConfigured: boolean } }).spotify.clientConfigured).toBe(false);
    if (process.env.SOMI_E2E_SHOTS) await chat.getByTestId('spotify-settings').screenshot({ path: join(process.env.SOMI_E2E_SHOTS, 'spotify-settings.png') });
    await quit(app);
  });
  it('bubble chat: talk to Somi in speech bubbles; heads-ups join them; Hidden hides them', async () => {
    const dataDir = newDataDir();
    const first = await launch(dataDir);
    await waitFor(() => state(first.chat), (s) => s.snapshot !== null);
    await quit(first.app);
    seedPref(dataDir, 'headsUps', { enabled: true, tabName: 'Heads-ups' });
    seedPref(dataDir, 'chatStyle', 'bubbles');
    const { app, chat, companion } = await launch(dataDir);
    if (!companion) throw new Error('companion window expected');
    await waitFor(() => state(chat), (s) => s.snapshot !== null && s.shell.runtimeAvailable);
    const win = (view: string) =>
      app.evaluate(({ BrowserWindow }, v) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(`view=${v}`));
        return w ? { visible: w.isVisible(), bounds: w.getBounds() } : null;
      }, view);
    let bubble: Page | undefined;
    await expect.poll(() => (bubble = app.windows().find((w) => w.url().includes('view=bubble'))) !== undefined).toBe(true);
    const b = bubble!;

    // The chat window stays closed at launch; the demo heads-up shows as Sera's bubble, not in the callout window.
    expect((await win('chat'))?.visible).toBe(false);
    await b.getByTestId('bubble-heads-up').waitFor({ timeout: 15_000 });
    expect((await win('callout'))?.visible ?? false).toBe(false);
    expect((await win('bubble'))?.visible).toBe(true);

    // Click Somi (same call the companion makes) → the type-here bubble; Return sends and clears it.
    await companion.evaluate(() => window.somi.composeBubble(true));
    await b.getByTestId('bubble-input').fill('Show a demo exam task');
    await b.getByTestId('bubble-input').press('Enter');
    await expect.poll(() => b.getByTestId('bubble-input').inputValue()).toBe('');
    await waitFor(() => state(chat), (s) => s.snapshot!.tasks.length === 1);
    await b.getByTestId('bubble-working').waitFor({ timeout: 15_000 });
    await waitFor(() => state(chat), (s) => s.snapshot!.tasks[0]!.status === 'succeeded', 80_000);
    await expect.poll(() => b.getByTestId('bubble-reply').textContent(), { timeout: 10_000 }).toMatch(/DEMO RECEIPT/);
    expect(await b.getByTestId('bubble-working').count()).toBe(0);

    // The bubbles sit beside Somi, inside the screen.
    const [cb, bb] = [(await win('companion'))!.bounds, (await win('bubble'))!.bounds];
    expect(bb.x + bb.width <= cb.x + cb.width / 2 || bb.x >= cb.x + cb.width / 2).toBe(true);

    // Hidden stays hidden; switching back to the chat window turns the bubbles off.
    await chat.evaluate(() => window.somi.setDisplayMode('hidden'));
    await expect.poll(async () => (await win('bubble'))?.visible).toBe(false);
    await chat.evaluate(() => window.somi.setDisplayMode('companion'));
    await companion.evaluate(() => window.somi.composeBubble(true));
    await expect.poll(async () => (await win('bubble'))?.visible).toBe(true);
    await chat.evaluate(() => window.somi.updatePreferences({ chatStyle: 'window' }));
    await expect.poll(async () => (await win('bubble'))?.visible).toBe(false);
    await quit(app);
  });

  it('voice (demo fixture): hold the mic to talk, the transcript goes through chat; spoken replies; no capture from a hidden window', async () => {
    const dataDir = newDataDir();
    const { app, chat, companion } = await launch(dataDir);
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    const voice = async () => ((await state(chat)).shell as unknown as { voice: { mode: string; phase: string; message: string | null } }).voice;
    expect((await voice()).mode).toBe('demo');
    const focusChat = () =>
      app.evaluate(({ app: a, BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=chat'))!;
        a.focus({ steal: true });
        w.show();
        w.focus();
      });
    await focusChat();

    // Hold the mic button: the listening line and the companion's mic badge show; releasing sends the fixture transcript.
    const mic = chat.getByTestId('mic-button');
    await expect.poll(() => mic.isEnabled()).toBe(true);
    await mic.hover();
    await chat.mouse.down();
    await chat.getByTestId('voice-listening').waitFor({ timeout: 10_000 });
    expect(await chat.getByTestId('voice-listening').textContent()).toMatch(/DEMO/);
    await companion!.getByTestId('companion-mic').waitFor({ timeout: 10_000 });
    await chat.mouse.up();
    const after = await waitFor(() => state(chat), (s) => s.snapshot!.messages.some((m) => m.role === 'user'));
    expect(after.snapshot!.messages.find((m) => m.role === 'user')!.content).toBe('When is my DEMO 101 midterm? Put it on my calendar');
    await waitFor(() => state(chat), (s) => s.snapshot!.tasks.length === 1);
    await expect.poll(async () => (await voice()).phase).toBe('idle');
    expect(await companion!.getByTestId('companion-mic').count()).toBe(0);

    // Live finding: voice must keep working after the first time, including after a quick tap.
    const userCount = async () => (await state(chat)).snapshot!.messages.filter((m) => m.role === 'user').length;
    await focusChat();
    await mic.hover();
    await chat.mouse.down();
    await chat.mouse.up(); // released before the session was even armed
    await expect.poll(userCount, { timeout: 15_000 }).toBe(2);
    await expect.poll(async () => (await voice()).phase).toBe('idle');
    await focusChat(); // the mic button needs a focused window; on a test host another app can take focus
    await mic.hover();
    await chat.mouse.down();
    await chat.getByTestId('voice-listening').waitFor({ timeout: 10_000 });
    await chat.mouse.up();
    await expect.poll(userCount, { timeout: 15_000 }).toBe(3);
    await expect.poll(async () => (await voice()).phase).toBe('idle');

    // Speak replies (fixture tone): a new Somi reply is spoken; Stop returns to idle at once.
    await chat.evaluate(async () => {
      const r = (await window.somi.getState()) as { ok: true; value: { snapshot: { preferences: { voice: Record<string, unknown> } } } };
      await window.somi.updatePreferences({ voice: { ...r.value.snapshot.preferences.voice, speakReplies: true } } as never);
    });
    // The demo tone lasts ~0.4 s, too short to catch by polling: record every voice phase the page is sent.
    await chat.evaluate(() => {
      const w = window as unknown as { __phases: string[] };
      w.__phases = [];
      window.somi.onState((st) => w.__phases.push((st as { shell: { voice: { phase: string } } }).shell.voice.phase));
    });
    await chat.getByTestId('chat-input').fill('Help');
    await chat.getByTestId('chat-send').click();
    await expect.poll(() => chat.evaluate(() => (window as unknown as { __phases: string[] }).__phases.includes('speaking')), { timeout: 15_000 }).toBe(true);
    await chat.evaluate(() => window.somi.voiceStop());
    await expect.poll(async () => (await voice()).phase).toBe('idle');

    // The mic button in a hidden window can't start a capture (only the hotkey may while Somi is hidden).
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=chat'))!.hide());
    const res = (await chat.evaluate(() => window.somi.voiceBegin())) as { ok: true; value: { ok: boolean; code?: string } };
    expect(res.value).toMatchObject({ ok: false, code: 'not_allowed' });
    expect((await voice()).phase).toBe('idle');

    await chat.evaluate(() => window.somi.openChat());
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-voice').click();
    await expect.poll(() => chat.getByTestId('voice-status').textContent()).toMatch(/demo/);
    await quit(app);
  });

  it('"Hey Somi" (fake microphone): the explanation, then a real local detection starts the same voice pipeline; Hidden and off close the mic', async () => {
    // Chromium's fake microphone plays a macOS `say` clip on a loop: silence, "Hey Somi", silence.
    // Everything after the microphone is the real pipeline: worklet → MessagePort → detector process → capture.
    const dataDir = newDataDir();
    const aiff = join(dataDir, 'hey.aiff');
    const wav = join(dataDir, 'hey.wav');
    execFileSync('/usr/bin/say', ['-o', aiff, '[[slnc 1500]] Hey Somi. [[slnc 5000]]']);
    execFileSync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', aiff, wav]);
    const { app, chat, companion, logs } = await launch(dataDir, { SOMI_E2E_FAKE_MIC: '1', SOMI_E2E_FAKE_MIC_FILE: wav });
    type Wake = { state: string; reason: string | null; micOpen: boolean };
    const wake = async () => ((await state(chat)).shell as unknown as { wake: Wake }).wake;
    const detector = () => app.evaluate(({ app: a }) => a.getAppMetrics().some((m) => m.serviceName === 'Somi Wake Word' || m.name === 'Somi Wake Word'));
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    // Off by default: no stream, no detector, no badge.
    expect(await wake()).toMatchObject({ state: 'off', micOpen: false });
    expect(await detector()).toBe(false);
    expect(await companion!.getByTestId('companion-wake').count()).toBe(0);

    // Turning it on explains first; "Not now" leaves it off.
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-voice').click();
    await chat.getByTestId('wake-toggle').click();
    await chat.getByTestId('wake-explain').waitFor();
    expect(await chat.getByTestId('wake-explain').textContent()).toMatch(/microphone stays open/);
    await chat.getByTestId('wake-cancel').click();
    expect((await wake()).state).toBe('off');
    await chat.getByTestId('wake-toggle').click();
    await chat.getByTestId('wake-accept').click();
    await expect.poll(async () => (await wake()).micOpen, { timeout: 15_000 }).toBe(true);
    await companion!.getByTestId('companion-wake').waitFor({ timeout: 10_000 });
    await expect.poll(detector, { timeout: 10_000 }).toBe(true);

    // The clip says "Hey Somi": the local detector hears it, Somi records (demo: fixture transcript) and sends it like typing.
    const user = await waitFor(() => state(chat), (s) => s.snapshot!.messages.some((m) => m.role === 'user'), 45_000);
    expect(user.snapshot!.messages.find((m) => m.role === 'user')!.content).toBe('When is my DEMO 101 midterm? Put it on my calendar');

    // Hidden closes the microphone; back on screen opens it again.
    await chat.evaluate(() => window.somi.setDisplayMode('hidden'));
    await expect.poll(wake, { timeout: 10_000 }).toMatchObject({ state: 'paused', micOpen: false });
    await chat.evaluate(() => window.somi.setDisplayMode('companion'));
    await expect.poll(async () => (await wake()).micOpen, { timeout: 10_000 }).toBe(true);

    // Off: the mic closes, the badge goes, the detector process exits.
    await chat.getByTestId('wake-toggle').click();
    await expect.poll(wake, { timeout: 10_000 }).toMatchObject({ state: 'off', micOpen: false });
    await expect.poll(() => companion!.getByTestId('companion-wake').count()).toBe(0);
    await expect.poll(detector, { timeout: 10_000 }).toBe(false);
    expect(logs.join('')).not.toMatch(/blocked renderer network request/);
    await quit(app);
  });

  it('routing table (D-069): try a request, add a rule, it persists and applies to the preview; reset restores the defaults', async () => {
    const dataDir = newDataDir();
    const { app, chat } = await launch(dataDir);
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-automation').click();
    const section = chat.getByTestId('routing-settings');
    await section.waitFor();
    const defaults = await section.getByTestId('routing-rule').count();
    expect(defaults).toBe(DEFAULT_ROUTING_RULES.length);
    await chat.getByTestId('routing-try').fill("what's due on gradescope this week");
    await expect.poll(() => chat.getByTestId('routing-verdict').textContent()).toMatch(/Sera \(Instinct\).*gradescope, due/);
    await chat.getByTestId('routing-try').fill('when are office hours');
    await expect.poll(() => chat.getByTestId('routing-verdict').textContent()).toMatch(/model decides/);
    await chat.getByTestId('routing-phrase').fill('Office Hours');
    await chat.getByTestId('routing-add').click();
    await expect.poll(() => section.getByTestId('routing-rule').count()).toBe(defaults + 1);
    await expect.poll(() => chat.getByTestId('routing-verdict').textContent()).toMatch(/Sera \(Instinct\).*office hours/);
    const prefs = async () => ((await state(chat)).snapshot as unknown as { preferences: { routing: { rules: { phrase: string; construct: string }[] } } }).preferences.routing.rules;
    expect((await prefs()).at(-1)).toEqual({ phrase: 'office hours', construct: 'instinct' });
    // An invalid phrase is refused with a reason and nothing is saved.
    await chat.getByTestId('routing-phrase').fill('rm -rf /');
    await chat.getByTestId('routing-add').click();
    await expect.poll(() => section.locator('.alert').textContent()).toMatch(/Use words/);
    expect(await prefs()).toHaveLength(defaults + 1);
    await chat.getByTestId('routing-reset').click();
    await expect.poll(async () => (await prefs()).length).toBe(defaults);
    await quit(app);
  });

  it('routines (D-070): examples ship off and unapproved; create one, save approves it, its trigger runs with no planner; editing a step drops the approval', async () => {
    const dataDir = newDataDir();
    const { app, chat } = await launch(dataDir);
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-automation').click();
    const section = chat.getByTestId('routines-settings');
    await section.waitFor();
    await expect.poll(() => section.getByTestId('routine-item').count()).toBe(2);
    expect(await section.getByTestId('routine-status').allTextContents()).toEqual(['not approved', 'not approved']);

    await section.getByTestId('routine-new').click();
    await section.getByTestId('routine-name').fill('Docs time');
    await section.getByTestId('routine-triggers').fill('open my docs please');
    await section.getByTestId('routine-step-kind').first().selectOption('open_url');
    await section.getByTestId('routine-step-text').first().fill('example.com');
    await section.getByTestId('routine-add-step').click();
    await section.getByTestId('routine-step-kind').nth(1).selectOption('muse');
    await section.getByTestId('routine-step-text').nth(1).fill("List today's events on my calendar.");
    // Each step shows its tier before saving.
    expect(await section.getByTestId('routine-tier').allTextContents()).toEqual(['tier: auto (runs without asking)', 'tier: auto (runs without asking)']);
    await section.getByTestId('routine-save').click();
    await expect.poll(() => section.getByTestId('routine-item').count()).toBe(3);
    await expect.poll(() => section.getByTestId('routine-status').nth(2).textContent()).toBe('on');

    await chat.getByTestId('routine-try').fill('open my docs pleas');
    await expect.poll(() => chat.getByTestId('routine-verdict').textContent()).toMatch(/"Docs time" \(close match, 1 edit/);

    // The trigger, said in chat: desktop step runs (dry run in this test), Seori's step needs live mode; no planner.
    await chat.getByTestId('tab-chat').click();
    await chat.getByTestId('chat-input').fill('Open my docs please');
    await chat.getByTestId('chat-send').click();
    const after = await waitFor(
      () => state(chat),
      (s) => (s.snapshot?.messages ?? []).some((m) => m.role === 'somi' && m.content.startsWith('Running "Docs time"')),
    );
    const reply = after.snapshot!.messages.find((m) => m.content.startsWith('Running "Docs time"'))!.content;
    expect(reply).toContain("Seori's part needs live mode");
    await waitFor(
      () => state(chat),
      (s) => ((s.snapshot?.tasks ?? []) as unknown as { title: string; status: string }[]).some((t) => t.title === 'Routine: Docs time' && t.status === 'succeeded'),
    );

    // Edit a step, then cancel: nothing changes and the routine keeps the approval.
    // Back in Settings, the group chosen before (Automation) is still showing.
    await chat.getByTestId('tab-settings').click();
    expect(await chat.getByTestId('settings-nav-automation').getAttribute('aria-selected')).toBe('true');
    await section.getByTestId('routine-edit').nth(2).click();
    await section.getByTestId('routine-step-text').first().fill('example.org');
    await section.getByTestId('routine-cancel-edit').click();
    await expect.poll(() => section.getByTestId('routine-status').nth(2).textContent()).toBe('on');
    await quit(app);
  });

  it('focus (D-074): add a rule, start a session, and loosening is refused; no polling in a dry run', async () => {
    const dataDir = newDataDir();
    const { app, chat } = await launch(dataDir);
    await waitFor(() => state(chat), (s) => s.snapshot !== null);
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-focus').click();
    const section = chat.getByTestId('focus-settings');
    await section.waitFor();
    await chat.getByTestId('focus-add-site').fill('https://www.YouTube.com/');
    await chat.getByTestId('focus-add-kind').selectOption('daily_limit');
    await chat.getByTestId('focus-add-limit').fill('30');
    await chat.getByTestId('focus-add-save').click();
    await expect.poll(() => section.getByTestId('focus-rule').allTextContents()).toEqual([expect.stringContaining('youtube.com: 30 min a day')]);
    // A bad site is refused with a reason.
    await chat.getByTestId('focus-add-site').fill('localhost:8080');
    await chat.getByTestId('focus-add-save').click();
    await expect.poll(() => chat.getByTestId('focus-message').textContent()).toMatch(/isn't a website I can watch/);

    await chat.getByTestId('focus-session-sites').fill('reddit.com');
    await chat.getByTestId('focus-session-start').click();
    await expect.poll(() => chat.getByTestId('focus-session').textContent()).toMatch(/reddit\.com\. Rules can only get stricter/);
    await section.getByRole('button', { name: /^Remove / }).click();
    await expect.poll(() => chat.getByTestId('focus-message').textContent()).toMatch(/Your focus session runs until .*so I can't remove the rule for youtube\.com/);
    expect(await section.getByTestId('focus-rule').count()).toBe(1);
    // The monitor never runs in a dry run (tests), so no browser is touched.
    const st = await state(chat);
    expect((st.shell as unknown as { focus: { polling: boolean; block: unknown } }).focus).toMatchObject({ polling: false, block: null });
    await quit(app);
  });

  it('setup checklist (M7): truthful statuses, skip, Done persists; Settings reopens it; data controls are present', async () => {
    const dataDir = newDataDir();
    const { app, chat } = await launch(dataDir, { SOMI_SHOW_SETUP: '1' });
    let setup: Page | undefined;
    await expect.poll(() => (setup = app.windows().find((w) => w.url().includes('view=setup'))) !== undefined, { timeout: 15_000 }).toBe(true);
    const s = setup!;
    await s.getByTestId('setup').waitFor();
    // A fresh demo install: nothing configured, said plainly.
    for (const id of ['claude', 'elevenlabs', 'google', 'sheet']) await expect.poll(() => s.getByTestId(`setup-${id}`).locator('.badge').textContent()).toBe('unconfigured');
    // iMessage is the default doorbell (D-066) and no handle is set yet: unconfigured, not ready.
    await expect.poll(() => s.getByTestId('setup-doorbell').locator('.badge').textContent()).toBe('unconfigured');
    await s.getByTestId('setup-google').getByRole('button', { name: 'Skip' }).click();
    await expect.poll(() => s.getByTestId('setup-google').locator('.badge').textContent()).toBe('skipped');
    await s.getByTestId('setup-done').click();
    const done = await waitFor(() => state(chat), (st) => (st.snapshot as unknown as { preferences: { setup: { done: boolean; skipped: string[] } } }).preferences.setup.done);
    expect((done.snapshot as unknown as { preferences: { setup: { skipped: string[] } } }).preferences.setup.skipped).toEqual(['google']);
    await expect.poll(() => app.windows().some((w) => w.url().includes('view=setup'))).toBe(false);

    // Reachable again from Settings; the data controls are there (delete and export confirm/ask in main).
    await chat.getByTestId('tab-settings').click();
    await chat.getByTestId('settings-nav-data').click();
    await expect.poll(() => chat.getByTestId('launch-at-login').isDisabled()).toBe(true); // dev build: only the installed app
    expect(await chat.getByTestId('delete-all').isVisible()).toBe(true);
    expect(await chat.getByTestId('export-diagnostics').isVisible()).toBe(true);
    await chat.getByTestId('open-setup').click();
    await expect.poll(() => app.windows().some((w) => w.url().includes('view=setup')), { timeout: 15_000 }).toBe(true);
    await quit(app);
  });
});
