import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SomiConfig, loadConfig } from '../../src/main/config';
import { resolveDataDir } from '../../src/main/paths';
import { installNetworkGuard } from '../../src/runtime/network-guard';
import { deriveCharacterState } from '../../src/shared/character';
import { tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

describe('local configuration', () => {
  it('missing config yields demo defaults with no credentials required', () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const { config, source, warnings } = loadConfig(dir, dir, {});
    expect(config.mode).toBe('demo');
    expect(source).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('the committed example config parses and contains placeholders only', () => {
    const raw = readFileSync(join(__dirname, '../../config/somi.example.json'), 'utf8');
    expect(SomiConfig.safeParse(JSON.parse(raw)).success).toBe(true);
    expect(raw).not.toMatch(/sk-|api[_-]?key|token|secret"/i);
  });

  it('invalid config is ignored with a warning; live mode falls back to demo', () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    writeFileSync(join(dir, 'somi.config.json'), JSON.stringify({ mode: 'turbo' }));
    expect(loadConfig(dir, dir, {}).warnings[0]).toMatch(/Ignoring invalid config/);
    writeFileSync(join(dir, 'somi.config.json'), JSON.stringify({ mode: 'live' }));
    const live = loadConfig(dir, dir, {});
    expect(live.config.mode).toBe('demo');
    expect(live.warnings[0]).toMatch(/cannot enable live mode/);
  });

  it('development and tests never share the packaged data directory', () => {
    const base = '/Users/x/Library/Application Support/Somi';
    expect(resolveDataDir({ envDir: undefined, isPackaged: true, defaultUserData: base })).toBe(base);
    expect(resolveDataDir({ envDir: undefined, isPackaged: false, defaultUserData: base })).not.toBe(base);
    expect(resolveDataDir({ envDir: '/tmp/somi-test', isPackaged: true, defaultUserData: base })).toBe('/tmp/somi-test');
  });
});

describe('demo network guard', () => {
  it('blocks and records fetch and WebSocket attempts', async () => {
    const target = { fetch: globalThis.fetch, WebSocket: undefined } as unknown as typeof globalThis;
    const guard = installNetworkGuard(target);
    await expect(target.fetch('https://api.example.com/v1')).rejects.toThrow(/blocked in demo mode/);
    expect(() => new (target as unknown as { WebSocket: new (u: string) => unknown }).WebSocket('wss://x.example')).toThrow();
    expect(guard.attempts).toEqual(['https://api.example.com/v1', 'wss://x.example']);
    guard.restore();
  });
});

describe('character state', () => {
  const t = (status: Parameters<typeof deriveCharacterState>[0][number]['status'], updatedAt = '2026-01-01T00:00:00.000Z') => ({ status, updatedAt });
  it('derives from workflow state with needs-input taking priority', () => {
    expect(deriveCharacterState([], false)).toBe('idle');
    expect(deriveCharacterState([], true)).toBe('planning');
    expect(deriveCharacterState([t('waiting_external')], false)).toBe('waiting');
    expect(deriveCharacterState([t('waiting_external'), t('running')], false)).toBe('working');
    expect(deriveCharacterState([t('running'), t('waiting_user')], false)).toBe('needs-input');
    expect(deriveCharacterState([t('succeeded', '2026-01-02T00:00:00.000Z'), t('failed')], false)).toBe('idle');
    expect(deriveCharacterState([t('failed', '2026-01-02T00:00:00.000Z'), t('succeeded')], false)).toBe('error');
  });
});
