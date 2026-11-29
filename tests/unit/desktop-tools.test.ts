import { describe, expect, it, vi } from 'vitest';
import { DesktopExecutor } from '../../src/main/desktop-tools';
import { normalizeUrl, resolveAppId } from '../../src/shared/desktop';

function make(platform: NodeJS.Platform = 'darwin', dryRun = false) {
  const deps = { platform, openExternal: vi.fn(async () => {}), execFile: vi.fn(async () => {}) };
  return { deps, exec: new DesktopExecutor(deps, { allowedApps: ['safari', 'calendar'], dryRun }) };
}

describe('URL validation', () => {
  it.each([
    ['example.com', 'https://example.com/'],
    ['http://localhost:3000/x', 'http://localhost:3000/x'],
    ['https://edstem.org/us/courses', 'https://edstem.org/us/courses'],
  ])('accepts %s', (input, out) => expect(normalizeUrl(input)).toBe(out));

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@example.com', 'ssh://host', 'a b.com', 'notahost', 'vscode://x', ''])(
    'rejects %s',
    (input) => expect(normalizeUrl(input)).toBeNull(),
  );
});

describe('DesktopExecutor', () => {
  it('opens only normalized http(s) URLs', async () => {
    const { deps, exec } = make();
    expect((await exec.execute({ tool: 'open_url', url: 'https://example.com/' })).ok).toBe(true);
    expect(deps.openExternal).toHaveBeenCalledWith('https://example.com/');
    expect((await exec.execute({ tool: 'open_url', url: 'file:///etc/passwd' })).ok).toBe(false);
    expect((await exec.execute({ tool: 'open_url', url: 'example.com' })).ok).toBe(false); // must already be normalized
    expect(deps.openExternal).toHaveBeenCalledTimes(1);
  });

  it('launches allowlisted apps by bundle id with execFile, never a shell string', async () => {
    const { deps, exec } = make();
    expect(await exec.execute({ tool: 'open_app', app: 'calendar' })).toMatchObject({ ok: true });
    expect(deps.execFile).toHaveBeenCalledWith('/usr/bin/open', ['-b', 'com.apple.iCal']);
  });

  it('refuses apps outside the configured allowlist and unknown app ids', async () => {
    const { deps, exec } = make();
    expect((await exec.execute({ tool: 'open_app', app: 'music' })).ok).toBe(false);
    expect((await exec.execute({ tool: 'open_app', app: 'Terminal' })).ok).toBe(false);
    expect((await exec.execute({ tool: 'run', cmd: 'ls' })).ok).toBe(false);
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('reports app launching as unsupported off macOS', async () => {
    const { deps, exec } = make('linux');
    expect(exec.available.ok).toBe(false);
    expect(await exec.execute({ tool: 'open_app', app: 'safari' })).toMatchObject({ ok: false });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('dry run records intent without launching', async () => {
    const { deps, exec } = make('darwin', true);
    expect(await exec.execute({ tool: 'open_app', app: 'safari' })).toEqual({ ok: true, detail: 'Would open Safari', dryRun: true });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('resolves app names case-insensitively from the fixed table only', () => {
    expect(resolveAppId('Calendar')).toBe('calendar');
    expect(resolveAppId('google chrome')).toBe('chrome');
    expect(resolveAppId('Terminal')).toBeNull();
  });
});
