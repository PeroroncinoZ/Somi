import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopExecutor } from '../../src/main/desktop-tools';
import { InstalledAppCatalog, parseInfoPlist, scanInstalledApps } from '../../src/main/installed-apps';
import { loadConfig } from '../../src/main/config';
import { matchApp, normalizeUrl, parseBrowserInstruction, toAppRef, type InstalledApp } from '../../src/shared/desktop';
import { FAKE_APPS, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

/** Fake execFile and a fixed scan: nothing is ever launched. */
function make(opts: { platform?: NodeJS.Platform; dryRun?: boolean; apps?: InstalledApp[]; defaultBrowser?: string } = {}) {
  const deps = {
    platform: opts.platform ?? 'darwin',
    openExternal: vi.fn(async () => {}),
    execFile: vi.fn(async (_file: string, _args: string[]) => {}),
    apps: async () => opts.apps ?? FAKE_APPS,
    defaultBrowserName: () => opts.defaultBrowser ?? 'Safari',
  };
  return { deps, exec: new DesktopExecutor(deps, { dryRun: opts.dryRun ?? false }) };
}
const app = (name: string) => toAppRef(FAKE_APPS.find((a) => a.name === name)!);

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

describe('resolving an app name against the installed apps', () => {
  it('exact, case-insensitive, ignoring ".app"', () => {
    expect(matchApp('calendar', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'Calendar' } });
    expect(matchApp('Google Chrome.app', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'Google Chrome' } });
  });
  it('aliases: "vs code", "chrome", "settings"', () => {
    expect(matchApp('vs code', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'Visual Studio Code' } });
    expect(matchApp('Chrome', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'Google Chrome' } });
    expect(matchApp('settings', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'System Settings' } });
  });
  it('a unique prefix', () => {
    expect(matchApp('visual', FAKE_APPS)).toMatchObject({ kind: 'one', app: { name: 'Visual Studio Code' } });
  });
  it('several matches → a question listing at most 5', () => {
    const m = matchApp('microsoft', FAKE_APPS);
    expect(m.kind).toBe('many');
    if (m.kind === 'many') expect(m.choices.map((a) => a.name)).toEqual(['Microsoft Edge', 'Microsoft Word', 'Microsoft Excel']);
    const lots = Array.from({ length: 9 }, (_, i) => ({ name: `Tool ${i}`, aliases: [], bundleId: `com.t.t${i}`, path: `/Applications/Tool ${i}.app` }));
    const many = matchApp('tool', lots);
    expect(many.kind === 'many' && many.choices.length).toBe(5);
  });
  it('no match', () => {
    expect(matchApp('Photoshop', FAKE_APPS)).toEqual({ kind: 'none' });
  });
  it('the same app in two folders counts once', () => {
    const dup = [...FAKE_APPS, { name: 'Notes', aliases: [], bundleId: 'com.apple.Notes', path: '/Users/x/Applications/Notes.app' }];
    expect(matchApp('notes', dup)).toMatchObject({ kind: 'one', app: { path: '/System/Applications/Notes.app' } });
  });
  it.each(['../../bin/sh', '/bin/sh', '/Applications/Calendar.app', 'run.command', 'Safari; rm -rf ~', '$(open -a Terminal)', 'Calendar\n--args'])('never matches %j', (name) => {
    expect(matchApp(name, FAKE_APPS).kind).toBe('none');
  });
});

describe('DesktopExecutor: only scanned bundles launch', () => {
  it('opens only normalized http(s) URLs', async () => {
    const { deps, exec } = make();
    expect((await exec.execute({ tool: 'open_url', url: 'https://example.com/' })).ok).toBe(true);
    expect((await exec.execute({ tool: 'open_url', url: 'file:///etc/passwd' })).ok).toBe(false);
    expect((await exec.execute({ tool: 'open_url', url: 'example.com' })).ok).toBe(false); // must already be normalized
    expect(deps.openExternal).toHaveBeenCalledTimes(1);
  });

  it('launches by bundle id with execFile, or by bundle path when there is no id', async () => {
    const { deps, exec } = make();
    expect(await exec.execute({ tool: 'open_app', app: app('Calendar') })).toMatchObject({ ok: true, detail: 'Opened Calendar' });
    expect(deps.execFile).toHaveBeenLastCalledWith('/usr/bin/open', ['-b', 'com.apple.iCal']);
    await exec.execute({ tool: 'open_app', app: app('Unsigned Tool') });
    expect(deps.execFile).toHaveBeenLastCalledWith('/usr/bin/open', ['-a', '/Users/test/Applications/Unsigned Tool.app']);
  });

  it.each([
    { name: 'sh', bundleId: null, path: '../../bin/sh' },
    { name: 'sh', bundleId: null, path: '/bin/sh' },
    { name: 'run', bundleId: null, path: '/Users/test/Desktop/run.command' },
    { name: 'Calendar; rm -rf ~', bundleId: null, path: '/System/Applications/Calendar.app; rm -rf ~' },
    { name: 'Calendar', bundleId: 'com.apple.Terminal', path: '/System/Applications/Calendar.app' }, // id swapped
    { name: 'Evil', bundleId: 'com.evil.app', path: '/tmp/Evil.app' },
  ])('rejects a reference that is not in the scan: %o', async (ref) => {
    const { deps, exec } = make();
    expect(await exec.execute({ tool: 'open_app', app: ref })).toMatchObject({ ok: false });
    expect(await exec.execute({ tool: 'open_private', browser: ref, url: null })).toMatchObject({ ok: false });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('refuses unknown tools and extra fields', async () => {
    const { deps, exec } = make();
    expect((await exec.execute({ tool: 'run', cmd: 'ls' })).ok).toBe(false);
    expect((await exec.execute({ tool: 'open_app', app: app('Calendar'), args: ['--args', '-x'] })).ok).toBe(false);
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('reports app launching as unsupported off macOS', async () => {
    const { deps, exec } = make({ platform: 'linux' });
    expect(exec.available.ok).toBe(false);
    expect(await exec.execute({ tool: 'open_app', app: app('Safari') })).toMatchObject({ ok: false });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('dry run records intent without launching', async () => {
    const { deps, exec } = make({ dryRun: true });
    expect(await exec.execute({ tool: 'open_app', app: app('Safari') })).toEqual({ ok: true, detail: 'Would open Safari', dryRun: true });
    expect(deps.execFile).not.toHaveBeenCalled();
  });
});

describe('private windows and opening a URL in a chosen browser', () => {
  it.each([
    ['Google Chrome', '--incognito'],
    ['Brave Browser', '--incognito'],
    ['Chromium', '--incognito'],
    ['Vivaldi', '--incognito'],
    ['Microsoft Edge', '--inprivate'],
    ['Firefox', '--private-window'],
  ])('%s gets %s from the code-owned table', async (name, flag) => {
    const { deps, exec } = make();
    const res = await exec.execute({ tool: 'open_private', browser: app(name), url: 'https://example.com/' });
    expect(res).toEqual({ ok: true, detail: `Opened a private window in ${name}`, dryRun: false });
    expect(deps.execFile).toHaveBeenCalledWith('/usr/bin/open', ['-na', app(name).path, '--args', flag, 'https://example.com/']);
  });

  it('a blank private window passes no URL', async () => {
    const { deps, exec } = make();
    await exec.execute({ tool: 'open_private', browser: app('Firefox'), url: null });
    expect(deps.execFile).toHaveBeenCalledWith('/usr/bin/open', ['-na', '/Applications/Firefox.app', '--args', '--private-window']);
  });

  it('Safari: resolve says no private windows, and the executor refuses without launching', async () => {
    const { deps, exec } = make();
    expect(await exec.resolve({ role: 'browser', name: 'safari' })).toMatchObject({ kind: 'one', privateWindows: false });
    expect(await exec.execute({ tool: 'open_private', browser: app('Safari'), url: 'https://example.com/' })).toMatchObject({ ok: false });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@example.com/', 'example.com', '--incognito'])('rejects the URL %j', async (url) => {
    const { deps, exec } = make();
    expect(await exec.execute({ tool: 'open_private', browser: app('Google Chrome'), url })).toMatchObject({ ok: false });
    expect(await exec.execute({ tool: 'open_url_in', browser: app('Google Chrome'), url })).toMatchObject({ ok: false });
    expect(deps.execFile).not.toHaveBeenCalled();
  });

  it('a private window result and error never contain the URL', async () => {
    const { deps, exec } = make();
    const ok = await exec.execute({ tool: 'open_private', browser: app('Google Chrome'), url: 'https://secret.example.com/path' });
    deps.execFile.mockRejectedValueOnce(new Error('boom https://secret.example.com/path'));
    const bad = await exec.execute({ tool: 'open_private', browser: app('Google Chrome'), url: 'https://secret.example.com/path' });
    expect(JSON.stringify([ok, bad])).not.toContain('secret.example.com');
  });

  it('open_url_in opens a normal window with open -a', async () => {
    const { deps, exec } = make();
    expect(await exec.execute({ tool: 'open_url_in', browser: app('Firefox'), url: 'https://example.com/' })).toMatchObject({ ok: true });
    expect(deps.execFile).toHaveBeenCalledWith('/usr/bin/open', ['-a', '/Applications/Firefox.app', 'https://example.com/']);
  });

  it('resolve: the default browser for an empty name; a non-browser is refused; ambiguity becomes choices', async () => {
    const { exec } = make({ defaultBrowser: 'Google Chrome' });
    expect(await exec.resolve({ role: 'browser', name: '' })).toMatchObject({ kind: 'one', app: { name: 'Google Chrome' }, privateWindows: true });
    expect(await exec.resolve({ role: 'browser', name: 'Notes' })).toMatchObject({ kind: 'none' });
    expect(await exec.resolve({ role: 'app', name: 'microsoft' })).toMatchObject({ kind: 'many', choices: ['Microsoft Edge', 'Microsoft Word', 'Microsoft Excel'] });
    expect(await exec.resolve({ role: 'app', name: 'Photoshop' })).toMatchObject({ kind: 'none' });
  });

  it('parses the planner instruction format', () => {
    expect(parseBrowserInstruction('url=https://example.com; browser=Firefox')).toEqual({ url: 'https://example.com', browser: 'Firefox' });
    expect(parseBrowserInstruction('url=; browser=')).toEqual({ url: '', browser: '' });
    expect(parseBrowserInstruction('open it privately')).toBeNull();
  });
});

/** A tiny bplist00 writer for a dictionary of ASCII strings (test fixture only). */
function binaryPlist(dict: Record<string, string>): Buffer {
  const entries = Object.entries(dict);
  const objs: Buffer[] = [];
  const str = (s: string) => Buffer.concat([Buffer.from([0x50 | Math.min(s.length, 15)]), ...(s.length >= 15 ? [Buffer.from([0x10, s.length])] : []), Buffer.from(s, 'latin1')]);
  const n = entries.length;
  objs.push(Buffer.from([0xd0 | n, ...entries.map((_, i) => 1 + i), ...entries.map((_, i) => 1 + n + i)]));
  for (const [k] of entries) objs.push(str(k));
  for (const [, v] of entries) objs.push(str(v));
  const offsets: number[] = [];
  let at = 8;
  for (const o of objs) {
    offsets.push(at);
    at += o.length;
  }
  const trailer = Buffer.alloc(32);
  trailer[6] = 2; // offset size
  trailer[7] = 1; // ref size
  trailer.writeBigUInt64BE(BigInt(objs.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(at), 24);
  const table = Buffer.alloc(offsets.length * 2);
  offsets.forEach((o, i) => table.writeUInt16BE(o, i * 2));
  return Buffer.concat([Buffer.from('bplist00', 'latin1'), ...objs, table, trailer]);
}

describe('installed-app scan', () => {
  it('reads XML and binary Info.plists, one level of subfolders, and nothing that is not a .app', async () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const bundle = (path: string, plist?: Buffer | string) => {
      mkdirSync(join(path, 'Contents'), { recursive: true });
      if (plist !== undefined) writeFileSync(join(path, 'Contents', 'Info.plist'), plist);
    };
    const a = join(dir, 'Applications');
    bundle(
      join(a, 'Visual Studio Code.app'),
      '<?xml version="1.0"?><plist><dict><key>CFBundleName</key><string>Code</string><key>CFBundleIdentifier</key><string>com.microsoft.VSCode</string></dict></plist>',
    );
    bundle(join(a, 'Firefox.app'), binaryPlist({ CFBundleIdentifier: 'org.mozilla.firefox', CFBundleName: 'Firefox' }));
    bundle(join(a, 'Adobe', 'Photoshop 2026.app'), binaryPlist({ CFBundleIdentifier: 'com.adobe.Photoshop' }));
    bundle(join(a, 'Deep', 'Deeper', 'Hidden.app'), '<plist/>'); // two levels down: not scanned
    bundle(join(a, 'NoPlist.app'));
    bundle(join(a, 'Bad Id.app'), '<plist><dict><key>CFBundleIdentifier</key><string>x; rm -rf ~</string></dict></plist>');
    writeFileSync(join(a, 'run.command'), '#!/bin/sh\n');
    writeFileSync(join(a, 'Fake.app'), 'not a directory');

    const apps = await scanInstalledApps([a, join(dir, 'missing')]);
    expect(apps.map((x) => [x.name, x.bundleId]).sort()).toEqual(
      [
        ['Bad Id', null],
        ['Firefox', 'org.mozilla.firefox'],
        ['NoPlist', null],
        ['Photoshop 2026', 'com.adobe.Photoshop'],
        ['Visual Studio Code', 'com.microsoft.VSCode'],
      ].sort(),
    );
    expect(apps.find((x) => x.name === 'Visual Studio Code')!.aliases).toEqual(['Code']);
    expect(matchApp('vs code', apps)).toMatchObject({ kind: 'one', app: { bundleId: 'com.microsoft.VSCode' } });
  });

  it('parseInfoPlist decodes XML entities and ignores other keys', () => {
    expect(parseInfoPlist(Buffer.from('<dict><key>CFBundleName</key><string>A &amp; B</string><key>Other</key><string>x</string></dict>'))).toEqual({ CFBundleName: 'A & B' });
    expect(parseInfoPlist(Buffer.from('bplist00garbage'))).toEqual({});
  });

  it('the catalog scans once, in memory, and refreshes on demand', async () => {
    let scans = 0;
    const cat = new InstalledAppCatalog(async () => (scans++, FAKE_APPS.slice(0, scans)));
    expect((await cat.ready()).length).toBe(1);
    await cat.ready();
    expect(scans).toBe(1);
    expect((await cat.refresh()).length).toBe(2);
  });
});

describe('config migration', () => {
  it('an old desktop.allowedApps setting loads without errors and is ignored', () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    writeFileSync(join(dir, 'somi.config.json'), JSON.stringify({ mode: 'demo', desktop: { allowedApps: ['safari', 'calendar', 'notes', 'finder'], dryRun: true } }));
    const loaded = loadConfig(dir, dir, {});
    expect(loaded.warnings).toEqual([]);
    expect(loaded.config.desktop).toEqual({ dryRun: true });
  });
});
