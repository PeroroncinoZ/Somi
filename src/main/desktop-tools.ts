import {
  browserSpec,
  DesktopRequest,
  matchApp,
  normalizeUrl,
  toAppRef,
  type AppRef,
  type DesktopResult,
  type InstalledApp,
  type ResolveRequest,
  type ResolveResult,
} from '../shared/desktop';
import { SPOTIFY_BUNDLE_ID } from '../shared/spotify';

export interface ScriptRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface DesktopDeps {
  platform: NodeJS.Platform;
  openExternal(url: string): Promise<void>;
  /** execFile-style launcher: no shell is involved. */
  execFile(file: string, args: string[]): Promise<void>;
  /** The installed-app scan (scans first if it hasn't run yet). */
  apps(): Promise<readonly InstalledApp[]>;
  /** The system's default https handler's name (Electron app.getApplicationNameForProtocol), or '' if unknown. */
  defaultBrowserName(): string;
  /** Spotify playlist lookup in main (D-065); absent → names can't be looked up, links still play. */
  spotify?: { find(query: string): Promise<ResolveResult> };
  /** Runs /usr/bin/osascript with fixed arguments (execFile, no shell). */
  osascript?(args: string[], timeoutMs: number): Promise<ScriptRun>;
}

/**
 * Plays a Spotify URI in the Spotify app (D-065). The script is fixed and the
 * URI arrives as argv, never spliced into the script. If Spotify wasn't
 * running it is opened first and given time to load. It returns Spotify's own
 * player state, so "playing" is what Spotify reports, not an assumption.
 */
export const SPOTIFY_PLAY_SCRIPT = [
  'on run argv',
  'set theUri to item 1 of argv',
  `set wasRunning to application id "${SPOTIFY_BUNDLE_ID}" is running`,
  `tell application id "${SPOTIFY_BUNDLE_ID}"`,
  'if not wasRunning then activate',
  'repeat with i from 1 to 12',
  'try',
  'if i is 1 or player state is not playing then play track theUri',
  'delay 0.8',
  'if player state is playing then return "playing"',
  'end try',
  'delay 0.7',
  'end repeat',
  'return (player state as text)',
  'end tell',
  'end run',
];
const SPOTIFY_TIMEOUT_MS = 30_000;


export interface DesktopPolicy {
  dryRun: boolean;
}

const OPEN = '/usr/bin/open';

/**
 * Typed desktop executor (main process). Input is revalidated here regardless
 * of what the runtime already checked: only .app bundles from the current
 * scan launch, with fixed arguments, and URLs must pass normalizeUrl.
 */
export class DesktopExecutor {
  constructor(
    private readonly deps: DesktopDeps,
    private readonly policy: DesktopPolicy,
  ) {}

  get available(): { ok: boolean; reason: string | null } {
    return this.deps.platform === 'darwin'
      ? { ok: true, reason: null }
      : { ok: false, reason: `App launching is implemented for macOS only (this host is ${this.deps.platform}).` };
  }

  /** Planning: a name → one installed app (or a Spotify playlist), a question, or why not. */
  async resolve(req: ResolveRequest): Promise<ResolveResult> {
    if (!this.available.ok) return { kind: 'none', reason: this.available.reason ?? 'Unsupported platform.' };
    const apps = await this.deps.apps();
    if (req.role === 'spotify') {
      if (!apps.some((a) => a.bundleId === SPOTIFY_BUNDLE_ID)) return { kind: 'none', reason: "The Spotify app isn't installed on this Mac." };
      if (!this.deps.spotify) return { kind: 'none', reason: "Spotify isn't set up (Settings → Spotify)." };
      return this.deps.spotify.find(req.name);
    }
    let name = req.name.trim();
    if (req.role === 'browser' && !name) {
      name = this.deps.defaultBrowserName().trim();
      if (!name) return { kind: 'none', reason: "I couldn't tell which browser is your default. Name one, or pick one in Settings → Desktop." };
    }
    const m = matchApp(name, apps);
    if (m.kind === 'none') {
      return { kind: 'none', reason: `I couldn't find ${req.role === 'browser' ? 'a browser' : 'an app'} called "${name.slice(0, 60)}" on this Mac.` };
    }
    if (m.kind === 'many') return { kind: 'many', choices: m.choices.map((a) => a.name) };
    const spec = browserSpec(m.app.bundleId);
    if (req.role === 'browser' && !spec && req.name.trim()) {
      // Only browsers Somi knows (or the system default) open web pages; "open x.com in Notes" is refused.
      const def = this.deps.defaultBrowserName().trim();
      const defMatch = def ? matchApp(def, apps) : null;
      if (defMatch?.kind !== 'one' || defMatch.app.path !== m.app.path)return { kind: 'none', reason: `${m.app.name} isn't a web browser I know how to use.` };
    }
    return { kind: 'one', app: toAppRef(m.app), privateWindows: spec?.privateArgs != null };
  }

  async execute(raw: unknown): Promise<DesktopResult> {
    const parsed = DesktopRequest.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'Rejected: not a valid desktop request.' };
    const req = parsed.data;
    if (req.tool === 'open_url') {
      const url = normalizeUrl(req.url);
      if (!url || url !== req.url) return { ok: false, error: 'Rejected: only plain http(s) URLs can be opened.' };
      if (this.policy.dryRun) return { ok: true, detail: `Would open ${url}`, dryRun: true };
      try {
        await this.deps.openExternal(url);
        return { ok: true, detail: `Opened ${url} in your default browser`, dryRun: false };
      } catch (err) {
        return { ok: false, error: `Could not open the URL: ${(err as Error).message}` };
      }
    }
    if (!this.available.ok) return { ok: false, error: this.available.reason ?? 'Unsupported platform.' };
    if (req.tool === 'play_spotify') return this.playSpotify(req.uri, req.name);

    const target = req.tool === 'open_app' ? req.app : req.browser;
    const app = await this.installed(target);
    if (!app) return { ok: false, error: `Rejected: "${target.name.slice(0, 60)}" isn't an app Somi found installed on this Mac.` };

    if (req.tool === 'open_app') {
      if (this.policy.dryRun) return { ok: true, detail: `Would open ${app.name}`, dryRun: true };
      return this.launch(app.bundleId ? ['-b', app.bundleId] : ['-a', app.path], `Opened ${app.name}`, `${app.name} could not be opened.`);
    }

    let url: string | null = null;
    if (req.url !== null) {
      url = normalizeUrl(req.url);
      if (!url || url !== req.url) return { ok: false, error: 'Rejected: only plain http(s) URLs can be opened.' };
    }

    if (req.tool === 'open_private') {
      const flags = browserSpec(app.bundleId)?.privateArgs;
      if (!flags) return { ok: false, error: `${app.name} doesn't support opening a private window from Somi.` };
      // The URL is deliberately left out of every detail and error (D-060 privacy).
      const done = `Opened a private window in ${app.name}`;
      if (this.policy.dryRun) return { ok: true, detail: `Would open a private window in ${app.name}`, dryRun: true };
      // -n: a new instance, so the flag is honored even if the browser is already running; it hands the window to the running one.
      return this.launch(['-na', app.path, '--args', ...flags, ...(url ? [url] : [])], done, `${app.name} could not open a private window.`);
    }

    const label = url ? `Opened ${url} in ${app.name}` : `Opened ${app.name}`;
    if (this.policy.dryRun) return { ok: true, detail: `Would open ${url ?? 'a window'} in ${app.name}`, dryRun: true };
    return this.launch(url ? ['-a', app.path, url] : ['-a', app.path], label, `${app.name} could not be opened.`);
  }

  /** Whether the Spotify app is in the current scan. */
  async spotifyInstalled(): Promise<boolean> {
    return (await this.deps.apps()).some((a) => a.bundleId === SPOTIFY_BUNDLE_ID);
  }

  private async playSpotify(uri: string, name: string): Promise<DesktopResult> {
    if (!(await this.spotifyInstalled())) return { ok: false, error: "The Spotify app isn't installed on this Mac." };
    if (this.policy.dryRun) return { ok: true, detail: `Would play ${name} on Spotify`, dryRun: true };
    if (!this.deps.osascript) return { ok: false, error: 'Controlling Spotify is not available in this build.' };
    let run: ScriptRun;
    try {
      run = await this.deps.osascript([...SPOTIFY_PLAY_SCRIPT.flatMap((line) => ['-e', line]), uri], SPOTIFY_TIMEOUT_MS);
    } catch {
      return { ok: false, error: 'Somi could not run the Spotify command.' };
    }
    const out = run.stdout.trim();
    if (run.exitCode === 0 && out === 'playing') return { ok: true, detail: `Playing ${name} on Spotify`, dryRun: false };
    if (/-1743|not allowed|Not authorized/i.test(run.stderr)) {
      return { ok: false, error: 'macOS didn\'t let Somi control Spotify. Allow it in System Settings → Privacy & Security → Automation → Somi → Spotify, then ask again.' };
    }
    if (run.timedOut) return { ok: false, error: "Spotify didn't respond in time." };
    if (run.exitCode === 0) return { ok: false, error: `Spotify opened ${name} but reports it is ${out || 'not playing'}. Press play in Spotify, or check that you're signed in.` };
    return { ok: false, error: 'Spotify could not start playing.' };
  }

  /** Installed browsers Somi knows, for Settings. */
  async browsers(): Promise<{ name: string; privateWindows: boolean }[]> {
    const seen = new Set<string>();
    return (await this.deps.apps())
      .filter((a) => browserSpec(a.bundleId) && !seen.has(a.bundleId!) && seen.add(a.bundleId!))
      .map((a) => ({ name: a.name, privateWindows: browserSpec(a.bundleId)!.privateArgs !== null }));
  }

  /** The scanned bundle a stored reference points at, or null. */
  private async installed(ref: AppRef): Promise<InstalledApp | null> {
    const apps = await this.deps.apps();
    return apps.find((a) => a.path === ref.path && a.bundleId === ref.bundleId && a.path.endsWith('.app')) ?? null;
  }

  private async launch(args: string[], detail: string, error: string): Promise<DesktopResult> {
    try {
      await this.deps.execFile(OPEN, args);
      return { ok: true, detail, dryRun: false };
    } catch {
      return { ok: false, error };
    }
  }
}
