import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { artUrl, listArtStems, readArt } from '../../src/main/art';
import { isSafeDataDir, wipeDataDir } from '../../src/main/data-reset';
import { buildDiagnostics, diagnosticsZip, redactText, type DiagnosticsInput } from '../../src/main/diagnostics';
import { crc32 } from '../../src/main/zip';
import { DEFAULT_PREFERENCES, type AppState, type RuntimeSnapshot, type ShellState } from '../../src/shared/schemas';
import { setupItems } from '../../src/shared/setup';
import { DEFAULT_VOICE_SETTINGS } from '../../src/shared/voice';
import { tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));

// Seeded secrets and personal data: none of these may appear in an export.
const SECRETS = {
  claude: 'sk-ant-api03-SEEDEDsecretKEY0123456789abcdefghijklmnop',
  eleven: 'sk_SEEDEDelevenlabs0123456789abcdefABCDEF',
  google: 'ya29.a0SEEDEDaccessTOKEN_0123456789',
  refresh: '1//0gSEEDEDrefreshTOKEN0123456789abcdef',
  email: 'student.seeded@uw.edu',
  phone: '+1 (206) 555-0142',
  sheet: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789SEED',
  transcript: 'SEEDED-TRANSCRIPT when is my midterm',
  result: 'SEEDED-AGENT-RESULT the code is 482913',
  title: 'SEEDED-TITLE Email Professor Smith',
  site: 'seededfocussite.com',
  reason: 'SEEDED-REASON reading for lab',
};

function shell(over: Partial<ShellState> = {}): ShellState {
  return {
    platform: 'darwin',
    shortcut: { accelerator: 'CommandOrControl+Shift+Space', registered: true, error: null },
    runtimeAvailable: true,
    runtimeError: null,
    desktopToolsAvailable: true,
    desktopToolsReason: null,
    effectiveMode: 'live',
    forcedDemo: false,
    google: { clientConfigured: true, connected: true, connecting: false, email: SECRETS.email, error: `invalid_grant for ${SECRETS.email} token ${SECRETS.refresh}`, secureStorageAvailable: true },
    spotify: { clientConfigured: true, connected: true, connecting: false, error: `Spotify token ${SECRETS.refresh} rejected`, appInstalled: true },
    model: { configured: true, secureStorageAvailable: true },
    notices: [],
    unseenDone: [],
    callout: null,
    companion: { peekSide: null, tucked: false, dash: null },
    bubble: { side: 'left', composing: false },
    voice: {
      mode: 'live', keyConfigured: true, secureStorageAvailable: true, phase: 'idle', message: `ElevenLabs rejected ${SECRETS.eleven}`, mic: 'granted',
      ptt: { accelerator: 'Alt+Space', registered: true, error: null }, usage: { month: '2026-12', ttsChars: 10, sttSeconds: 3 },
    },
    wake: { state: 'listening', reason: null, micOpen: true, cpu: { detector: 1.2, window: 3.4 } },
    focus: {
      block: { site: { domain: SECRETS.site, path: null }, label: SECRETS.site, line: `Off ${SECRETS.site}`, reason: 'limit', snoozesLeft: 1 },
      blockNote: `${SECRETS.reason} on ${SECRETS.site}`,
      polling: true,
      browsers: { 'com.google.Chrome': 'ok' },
      tickMs: 40,
      note: `Automation denied for ${SECRETS.site}`,
    },
    app: { packaged: true, version: '0.1.0', launchAtLogin: false, loginItemSupported: true, loginItemNote: null, artInstalled: false },
    ...over,
  };
}

function snapshot(): RuntimeSnapshot {
  const now = '2026-12-03T18:00:00.000Z';
  return {
    mode: 'live',
    messages: [
      { id: 'msg_1', role: 'user', content: SECRETS.transcript, createdAt: now, taskId: null, speech: null },
      { id: 'msg_2', role: 'somi', content: SECRETS.result, createdAt: now, taskId: null, speech: SECRETS.result },
    ],
    tasks: [
      {
        id: 'task_1', title: SECRETS.title, request: `${SECRETS.transcript} ${SECRETS.email}`, status: 'failed', connectionMode: 'live', createdAt: now, updatedAt: now,
        lastCheckAt: null, nextCheckAt: null, statusReason: `Muse said: ${SECRETS.result} (${SECRETS.phone})`,
        inputRequest: { code: 'approval', message: `Email ${SECRETS.email}`, choices: [] },
        steps: [{ id: 'step_1', index: 0, capability: 'muse.create_row', title: SECRETS.title, owner: 'Muse bridge', status: 'failed', attempts: 2, runAfter: null, output: { result: SECRETS.result, sheet: SECRETS.sheet } }],
        receipts: [], output: { result: SECRETS.result }, policy: 'policy:auto',
      },
    ],
    preferences: {
      ...DEFAULT_PREFERENCES,
      liveMode: true,
      muse: { ...DEFAULT_PREFERENCES.muse, spreadsheetId: SECRETS.sheet, sheetName: 'Queue', museEmail: SECRETS.email, senderEmail: SECRETS.email },
      instinct: { doorbell: 'imessage', handle: SECRETS.phone },
      calendarName: 'Professor Smith office hours',
      voice: { ...DEFAULT_VOICE_SETTINGS, voiceId: 'VOICEidSEEDED0001', voiceName: 'My cloned voice' },
    },
    connections: [{ id: 'muse-bridge', label: 'Muse', mode: 'live', reason: `sheet ${SECRETS.sheet}`, capabilities: [] }],
    characterState: 'idle',
    headsUpWatch: { state: 'error', message: `Tab missing in ${SECRETS.sheet}`, lastCheckAt: now, nextCheckAt: null },
    focus: {
      rules: [{ id: 'fr_seeded1', site: { domain: SECRETS.site, path: null }, kind: 'daily_limit', enabled: true, limitMin: 30, schedule: null }],
      session: { sites: [{ domain: SECRETS.site, path: null }], startedAt: now, endsAt: now },
      settings: { speakAloud: true, freshLines: false, snoozesPerDay: 2 },
      today: [{ site: SECRETS.site, seconds: 600 }],
      active: true,
    },
  } as RuntimeSnapshot;
}

function input(): DiagnosticsInput {
  return {
    now: new Date('2026-12-03T18:00:00.000Z'),
    versions: { app: '0.1.0', electron: '45.5.0', chrome: '142.0.0.0', node: '24.11.0', macOS: '26.6', arch: 'arm64' },
    packaged: true,
    shell: shell(),
    snapshot: snapshot(),
    mainErrors: [`Google said invalid_grant for ${SECRETS.email}`, `Bearer ${SECRETS.google}`, `see https://docs.google.com/spreadsheets/d/${SECRETS.sheet}/edit`, `call ${SECRETS.phone}`],
  };
}

/** Reads the stored entries back out of our zip (no external tool). */
function unzip(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8);
    const crc = buf.readUInt32LE(at + 14);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 30, at + 30 + nameLen);
    const raw = buf.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
    const data = method === 0 ? raw : inflateRawSync(raw);
    expect(crc32(data)).toBe(crc);
    out[name] = data.toString('utf8');
    at += 30 + nameLen + extra + size;
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
  return out;
}

describe('diagnostics export (seeded secrets never leave)', () => {
  it('the zip holds diagnostics.json and README.txt, and none of the seeded secrets or personal data', () => {
    const files = unzip(diagnosticsZip(input()));
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'diagnostics.json']);
    const all = Object.values(files).join('\n');
    for (const [what, secret] of Object.entries(SECRETS)) expect(all, what).not.toContain(secret);
    for (const fragment of ['SEEDED', '555-0142', 'uw.edu', 'Professor Smith', 'cloned voice', 'docs.google.com', '482913']) expect(all).not.toContain(fragment);
  });

  it('keeps what diagnosis needs: versions, connection states, task and step states', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- reading back a JSON report
    const d = buildDiagnostics(input()) as Record<string, any>;
    expect(d.app).toMatchObject({ app: '0.1.0', electron: '45.5.0', macOS: '26.6', arch: 'arm64', packaged: true, effectiveMode: 'live' });
    expect(d.connections.google).toMatchObject({ connected: true });
    expect(d.connections.voice).toMatchObject({ mode: 'live', mic: 'granted' });
    expect(d.settings).toMatchObject({ taskSheetSet: true, doorbell: 'imessage', doorbellHandleSet: true, calendarSet: true });
    expect(d.tasks.counts).toEqual({ failed: 1 });
    expect(d.tasks.recent[0]).toMatchObject({ status: 'failed', needsInput: 'approval', steps: [{ capability: 'muse.create_row', status: 'failed', attempts: 2 }] });
    expect(d.tasks.recent[0].createdAt).toBe('2026-12-03T18:00:00.000Z'); // dates survive the phone rule
    expect(d.recentErrors).toContain('Google said invalid_grant for [email]');
  });

  it('redactText', () => {
    expect(redactText(`key ${SECRETS.claude} and ${SECRETS.eleven}`)).toBe('key [key] and [key]');
    expect(redactText('mail me: a.b+c@example.co.uk')).toBe('mail me: [email]');
    expect(redactText('call 206-555-0142 or +44 20 7946 0958')).toBe('call [phone] or [phone]');
    expect(redactText('at 2026-12-03T18:00:00.000Z, build 45.5.0')).toBe('at 2026-12-03T18:00:00.000Z, build 45.5.0');
    expect(redactText('/Users/someone/Library/Application Support/Somi')).toBe('~/Library/Application Support/Somi');
  });
});

describe('runtime character art (packaged build)', () => {
  it('serves only <stem>.png from the character folder', () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const art = join(dir, 'character');
    mkdirSync(art);
    writeFileSync(join(art, 'face-look.png'), 'PNG');
    writeFileSync(join(art, 'notes.txt'), 'x');
    writeFileSync(join(dir, 'secret.png'), 'NO');
    expect(listArtStems(art)).toEqual(['face-look']);
    expect(listArtStems(join(dir, 'missing'))).toEqual([]);
    expect(readArt(art, artUrl('face-look'))?.toString()).toBe('PNG');
    for (const url of [
      'somi-art://character/../secret.png',
      'somi-art://character/%2e%2e/secret.png',
      'somi-art://character/notes.txt',
      'somi-art://other/face-look.png',
      'somi-art://character/face-look.png?x=1',
      'file:///etc/passwd',
      'somi-art://character/missing.png',
    ]) {
      expect(readArt(art, url), url).toBeNull();
    }
  });
});

describe('delete all Somi data', () => {
  it('wipes the data folder except the character art', () => {
    const { dir, cleanup } = tempDir();
    cleanups.push(cleanup);
    const data = join(dir, 'Somi');
    mkdirSync(join(data, 'secrets'), { recursive: true });
    mkdirSync(join(data, 'character'));
    for (const f of ['somi.db', 'somi.db-wal', 'voice-usage.json', 'somi.config.json', 'secrets/anthropic-api-key.enc', 'character/face-look.png']) writeFileSync(join(data, f), 'x');
    mkdirSync(join(data, 'Local Storage'));
    expect(wipeDataDir(data, undefined, '/Users/nobody')).toEqual(['Local Storage', 'secrets', 'somi.config.json', 'somi.db', 'somi.db-wal', 'voice-usage.json']);
    expect(readdirSync(data)).toEqual(['character']);
  });

  it.each(['/', '/Users/nobody', '/Users', '/Users/nobody/Documents', '/tmp/x'])('refuses %s', (dir) => {
    expect(isSafeDataDir(dir, '/Users/nobody')).toBe(false);
    expect(() => wipeDataDir(dir, undefined, '/Users/nobody')).toThrow(/Refusing/);
  });

  it('accepts the installed and development folders', () => {
    expect(isSafeDataDir('/Users/nobody/Library/Application Support/Somi', '/Users/nobody')).toBe(true);
    expect(isSafeDataDir('/Users/nobody/Library/Application Support/Somi Dev', '/Users/nobody')).toBe(true);
  });
});

describe('setup checklist statuses are truthful', () => {
  const state = (s: Partial<ShellState>, prefs: Partial<RuntimeSnapshot['preferences']> = {}): AppState => ({ shell: shell(s), snapshot: { ...snapshot(), preferences: { ...snapshot().preferences, ...prefs } } });
  const status = (st: AppState) => Object.fromEntries(setupItems(st).map((i) => [i.id, i.status]));

  it('fresh install in demo mode: everything unconfigured except the manual doorbell (demo)', () => {
    const fresh = state(
      { effectiveMode: 'demo', model: { configured: false, secureStorageAvailable: true }, google: { ...shell().google, connected: false }, voice: { ...shell().voice, keyConfigured: false, mic: 'not-determined' } },
      { muse: DEFAULT_PREFERENCES.muse, instinct: { doorbell: 'manual', handle: null } },
    );
    expect(status(fresh)).toEqual({ claude: 'unconfigured', elevenlabs: 'unconfigured', google: 'unconfigured', sheet: 'unconfigured', doorbell: 'demo', microphone: 'unconfigured', messages: 'unconfigured' });
  });

  it('configured and live', () => {
    expect(status(state({}))).toEqual({ claude: 'live', elevenlabs: 'live', google: 'live', sheet: 'live', doorbell: 'live', microphone: 'live', messages: 'live' });
  });

  it('a denied microphone says where to fix it; skipped items are marked', () => {
    const st = state({ voice: { ...shell().voice, mic: 'denied' } }, { setup: { done: false, skipped: ['google'] } });
    const items = setupItems(st);
    expect(items.find((i) => i.id === 'microphone')).toMatchObject({ status: 'unconfigured', detail: expect.stringMatching(/System Settings/) });
    expect(items.find((i) => i.id === 'google')?.skipped).toBe(true);
  });
});
