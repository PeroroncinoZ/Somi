/// <reference lib="dom" />
/**
 * GUI smoke tests against the built Electron app (run `npm run test:e2e`).
 * Each launch uses an isolated temporary data directory and dry-run desktop
 * tools. These exercise real windows on the host; they need a desktop session.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/storage/database';
import type {} from '../../src/preload/api'; // window.somi typings

const ROOT = resolve(__dirname, '../..');
const ELECTRON = join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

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
    await expect.poll(() => comp.locator('svg.portrait').getAttribute('data-state'), { timeout: 10_000 }).toMatch(/working|waiting|planning/);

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
    await expect.poll(() => chat.getByTestId('google-status').textContent()).toMatch(/not imported.*not connected/);
    // The automatic Instinct doorbell is opt-in: the default stays manual.
    await expect.poll(() => chat.getByTestId('instinct-doorbell').inputValue()).toBe('manual');
    await quit(app);
  });
});
