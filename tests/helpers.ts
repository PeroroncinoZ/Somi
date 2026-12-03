import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '../src/runtime/clock';
import { sequentialIds } from '../src/runtime/ids';
import { createRuntime, type Runtime } from '../src/runtime/runtime';
import type { DesktopBridge } from '../src/runtime/engine';
import { browserSpec, matchApp, toAppRef, type DesktopRequest, type InstalledApp, type ResolveRequest, type ResolveResult } from '../src/shared/desktop';
import { matchPlaylist, parseSpotifyLink, type SpotifyPlaylist } from '../src/shared/spotify';

export const PACING = { stepDelayMs: 1000, replyDelayMs: 5000 };

export function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'somi-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A fixed "installed apps" list for tests (no real scan). */
export const FAKE_APPS: InstalledApp[] = [
  { name: 'Calendar', aliases: [], bundleId: 'com.apple.iCal', path: '/System/Applications/Calendar.app' },
  { name: 'Notes', aliases: [], bundleId: 'com.apple.Notes', path: '/System/Applications/Notes.app' },
  { name: 'Safari', aliases: [], bundleId: 'com.apple.Safari', path: '/Applications/Safari.app' },
  { name: 'Google Chrome', aliases: ['Chrome'], bundleId: 'com.google.Chrome', path: '/Applications/Google Chrome.app' },
  { name: 'Firefox', aliases: [], bundleId: 'org.mozilla.firefox', path: '/Applications/Firefox.app' },
  { name: 'Brave Browser', aliases: ['Brave'], bundleId: 'com.brave.Browser', path: '/Applications/Brave Browser.app' },
  { name: 'Chromium', aliases: [], bundleId: 'org.chromium.Chromium', path: '/Applications/Chromium.app' },
  { name: 'Vivaldi', aliases: [], bundleId: 'com.vivaldi.Vivaldi', path: '/Applications/Vivaldi.app' },
  { name: 'Microsoft Edge', aliases: [], bundleId: 'com.microsoft.edgemac', path: '/Applications/Microsoft Edge.app' },
  { name: 'Microsoft Word', aliases: [], bundleId: 'com.microsoft.Word', path: '/Applications/Microsoft Word.app' },
  { name: 'Microsoft Excel', aliases: [], bundleId: 'com.microsoft.Excel', path: '/Applications/Microsoft Excel.app' },
  { name: 'Visual Studio Code', aliases: ['Code'], bundleId: 'com.microsoft.VSCode', path: '/Applications/Visual Studio Code.app' },
  { name: 'System Settings', aliases: [], bundleId: 'com.apple.systempreferences', path: '/System/Applications/System Settings.app' },
  { name: 'Unsigned Tool', aliases: [], bundleId: null, path: '/Users/test/Applications/Unsigned Tool.app' },
];

export class FakeDesktop implements DesktopBridge {
  calls: DesktopRequest[] = [];
  apps: InstalledApp[] = FAKE_APPS;
  defaultBrowser = 'Safari';
  /** 'dry' (default): nothing opens; 'real': reports a real open; 'fail': the open fails. */
  outcome: 'dry' | 'real' | 'fail' = 'dry';
  async execute(request: DesktopRequest) {
    this.calls.push(request);
    if (this.outcome === 'fail') return { ok: false as const, error: 'open exited with code 1' };
    if (this.outcome === 'real') return { ok: true as const, detail: 'Opened it', dryRun: false };
    const what = request.tool === 'open_url' ? request.url : request.tool === 'open_app' ? request.app.name : request.tool === 'play_spotify' ? request.name : request.browser.name;
    return { ok: true as const, detail: request.tool === 'open_private' ? `Would open a private window in ${what}` : `Would open ${what}`, dryRun: true };
  }
  /** Spotify library stand-in (D-065); null → lookups fail as if Spotify weren't connected. */
  playlists: SpotifyPlaylist[] | null = [
    { name: 'Study Mix', uri: 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA', owner: 'me' },
    { name: 'Lofi Morning', uri: 'spotify:playlist:BBBBBBBBBBBBBBBBBBBBBB', owner: 'me' },
    { name: 'Lofi Night', uri: 'spotify:playlist:CCCCCCCCCCCCCCCCCCCCCC', owner: 'me' },
  ];
  async resolve(req: ResolveRequest): Promise<ResolveResult> {
    if (req.role === 'spotify') {
      const link = parseSpotifyLink(req.name);
      if (link) return { kind: 'media', name: 'that Spotify link', uri: link, owner: null, source: 'link' };
      if (!this.playlists) return { kind: 'none', reason: "Spotify isn't connected (Settings → Spotify)." };
      const p = matchPlaylist(req.name, this.playlists);
      if (p.kind === 'one') return { kind: 'media', name: p.playlist.name, uri: p.playlist.uri, owner: p.playlist.owner, source: 'library' };
      if (p.kind === 'many') return { kind: 'many', choices: p.choices.map((c) => c.name) };
      return { kind: 'none', reason: `I couldn't find a Spotify playlist called "${req.name}".` };
    }
    const m = matchApp(req.name || (req.role === 'browser' ? this.defaultBrowser : ''), this.apps);
    if (m.kind === 'none') return { kind: 'none', reason: `I couldn't find ${req.role === 'browser' ? 'a browser' : 'an app'} called "${req.name}" on this Mac.` };
    if (m.kind === 'many') return { kind: 'many', choices: m.choices.map((a) => a.name) };
    return { kind: 'one', app: toAppRef(m.app), privateWindows: browserSpec(m.app.bundleId)?.privateArgs != null };
  }
}

/** Deterministic byte source for Muse task IDs and nonces. */
export function seqBytes(): (n: number) => Buffer {
  let k = 0;
  return (n) => createHash('sha256').update(String(k++)).digest().subarray(0, n);
}

export function openLiveRuntime(
  dir: string,
  clock: ManualClock,
  google: import('./fake-google').FakeGoogle,
  ids = sequentialIds(),
  messages?: import('./fake-messages').FakeMessages,
  model?: import('./fake-model').FakeModel,
): Runtime {
  return createRuntime({
    dataDir: dir, clock, ids, desktop: new FakeDesktop(), google, messages, model, mode: 'live', pacing: PACING,
    autoSchedule: false, random: () => 0.5, randomBytes: seqBytes(),
  });
}

export function openRuntime(dir: string, clock: ManualClock, ids = sequentialIds(), desktop = new FakeDesktop()): Runtime {
  return createRuntime({ dataDir: dir, clock, ids, desktop, pacing: PACING, autoSchedule: false });
}

/** Advances the manual clock in steps, running due work, until idle or limit. */
export async function drain(rt: Runtime, clock: ManualClock, { stepMs = 500, maxMs = 60_000 } = {}): Promise<void> {
  for (let elapsed = 0; elapsed <= maxMs; elapsed += stepMs) {
    await rt.engine.runDueWork();
    clock.advance(stepMs);
  }
}

export function taskStatus(rt: Runtime, taskId: string) {
  return rt.engine.repository.getTask(taskId)?.status;
}

export function count(rt: Runtime, sql: string, ...params: (string | number)[]): number {
  return (rt.db.prepare(sql).get(...params) as { n: number }).n;
}
