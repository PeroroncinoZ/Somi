import { KNOWN_APPS, DesktopRequest, normalizeUrl, type AppId, type DesktopResult } from '../shared/desktop';

export interface DesktopDeps {
  platform: NodeJS.Platform;
  openExternal(url: string): Promise<void>;
  /** execFile-style launcher: no shell is involved. */
  execFile(file: string, args: string[]): Promise<void>;
}

export interface DesktopPolicy {
  allowedApps: AppId[];
  dryRun: boolean;
}

/**
 * Typed, allowlisted desktop executor (main process). Input is revalidated
 * here regardless of what the runtime already checked.
 */
export class DesktopExecutor {
  readonly log: DesktopRequest[] = [];
  constructor(
    private readonly deps: DesktopDeps,
    private readonly policy: DesktopPolicy,
  ) {}

  get available(): { ok: boolean; reason: string | null } {
    return this.deps.platform === 'darwin'
      ? { ok: true, reason: null }
      : { ok: false, reason: `App launching is implemented for macOS only (this host is ${this.deps.platform}).` };
  }

  async execute(raw: unknown): Promise<DesktopResult> {
    const parsed = DesktopRequest.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'Rejected: not a valid desktop request.' };
    const req = parsed.data;
    if (req.tool === 'open_url') {
      const url = normalizeUrl(req.url);
      if (!url || url !== req.url) return { ok: false, error: 'Rejected: only plain http(s) URLs can be opened.' };
      this.log.push(req);
      if (this.policy.dryRun) return { ok: true, detail: `Would open ${url}`, dryRun: true };
      try {
        await this.deps.openExternal(url);
        return { ok: true, detail: `Opened ${url} in your default browser`, dryRun: false };
      } catch (err) {
        return { ok: false, error: `Could not open the URL: ${(err as Error).message}` };
      }
    }
    if (!this.policy.allowedApps.includes(req.app)) {
      return { ok: false, error: `${KNOWN_APPS[req.app].label} is not in the allowed app list (Settings → config).` };
    }
    if (!this.available.ok) return { ok: false, error: this.available.reason ?? 'Unsupported platform.' };
    const app = KNOWN_APPS[req.app];
    this.log.push(req);
    if (this.policy.dryRun) return { ok: true, detail: `Would open ${app.label}`, dryRun: true };
    try {
      await this.deps.execFile('/usr/bin/open', ['-b', app.bundleId]);
      return { ok: true, detail: `Opened ${app.label}`, dryRun: false };
    } catch {
      return { ok: false, error: `${app.label} could not be opened. It may not be installed.` };
    }
  }
}
