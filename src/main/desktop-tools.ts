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

export interface DesktopDeps {
  platform: NodeJS.Platform;
  openExternal(url: string): Promise<void>;
  /** execFile-style launcher: no shell is involved. */
  execFile(file: string, args: string[]): Promise<void>;
  /** The installed-app scan (scans first if it hasn't run yet). */
  apps(): Promise<readonly InstalledApp[]>;
  /** The system's default https handler's name (Electron app.getApplicationNameForProtocol), or '' if unknown. */
  defaultBrowserName(): string;
}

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

  /** Planning: a name → one installed app, a question, or why not. */
  async resolve(req: ResolveRequest): Promise<ResolveResult> {
    if (!this.available.ok) return { kind: 'none', reason: this.available.reason ?? 'Unsupported platform.' };
    const apps = await this.deps.apps();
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
