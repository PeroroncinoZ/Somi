import { describe, expect, it, vi } from 'vitest';
import { createIpcDispatcher, makeTrustedUrlCheck, type IpcHandlers } from '../../src/main/ipc';
import { MainToRuntime, RuntimeToMain } from '../../src/shared/runtime-protocol';
import { AgentJob, AgentResult } from '../../src/shared/schemas';

const RENDERER = '/Applications/Somi.app/Contents/Resources/app/out/renderer/index.html';
const trusted = { senderFrame: { url: `file://${RENDERER}?view=chat` } };

function setup() {
  const handlers = {
    'state:get': vi.fn(() => 'state'),
    'chat:send': vi.fn(() => 'sent'),
    'task:control': vi.fn(() => null),
    'prefs:update': vi.fn(() => null),
    'routines:update': vi.fn(() => null),
    'routines:run': vi.fn(() => null),
    'display:set-mode': vi.fn(() => null),
    'shortcut:set': vi.fn(() => null),
    'window:open-chat': vi.fn(() => null),
    'task:resolve': vi.fn(() => null),
    'google:import-client': vi.fn(() => null),
    'google:connect': vi.fn(() => null),
    'google:disconnect': vi.fn(() => null),
    'spotify:set-client': vi.fn(() => null),
    'spotify:connect': vi.fn(() => null),
    'spotify:disconnect': vi.fn(() => null),
    'muse:check-sheet': vi.fn(() => null),
    'app:relaunch': vi.fn(() => null),
    'model:import-key': vi.fn(() => null),
    'model:clear-key': vi.fn(() => null),
    'headsups:check-tab': vi.fn(() => null),
    'task:open': vi.fn(() => null),
    'callout:dismiss': vi.fn(() => null),
    'companion:drag': vi.fn(() => null),
    'companion:hit': vi.fn(() => null),
    'companion:untuck': vi.fn(() => null),
    'companion:jump': vi.fn(() => null),
    'bubble:layout': vi.fn(() => null),
    'bubble:compose': vi.fn(() => null),
    'voice:begin': vi.fn(() => null),
    'voice:transcribe': vi.fn(() => null),
    'voice:cancel': vi.fn(() => null),
    'voice:stop': vi.fn(() => null),
    'voice:playback': vi.fn(() => null),
    'voice:import-key': vi.fn(() => null),
    'voice:clear-key': vi.fn(() => null),
    'voice:test-key': vi.fn(() => null),
    'wake:set': vi.fn(() => null),
    'voice:list-voices': vi.fn(() => null),
    'voice:set-ptt': vi.fn(() => null),
    'voice:preview': vi.fn(() => null),
    'desktop:apps': vi.fn(() => null),
    'desktop:refresh-apps': vi.fn(() => null),
    'setup:open': vi.fn(() => null),
    'setup:close': vi.fn(() => null),
    'window:open-settings': vi.fn(() => null),
    'app:set-login-item': vi.fn(() => null),
    'app:export-diagnostics': vi.fn(() => null),
    'app:delete-all-data': vi.fn(() => null),
    'focus:update': vi.fn(() => null),
    'focus:block': vi.fn(() => null),
  } satisfies IpcHandlers;
  const dispatch = createIpcDispatcher(handlers, makeTrustedUrlCheck(RENDERER, null));
  return { handlers, dispatch };
}

describe('renderer → main IPC boundary', () => {
  it('passes a valid request to its handler with parsed data', async () => {
    const { handlers, dispatch } = setup();
    const res = await dispatch('chat:send', trusted, { text: '  Show a demo exam task ' });
    expect(res).toEqual({ ok: true, value: 'sent' });
    expect(handlers['chat:send']).toHaveBeenCalledWith({ text: 'Show a demo exam task' }, { senderId: null });
  });

  it.each([
    ['unknown channel', 'shell:exec', { cmd: 'rm -rf ~' }],
    ['prototype key as channel', '__proto__', {}],
    ['empty chat text', 'chat:send', { text: '   ' }],
    ['task:open with a malformed task id', 'task:open', { taskId: '../../etc/passwd' }],
    ['companion:drag with a fractional coordinate', 'companion:drag', { phase: 'move', x: 1.5, y: 2 }],
    ['companion:drag with an unknown phase', 'companion:drag', { phase: 'teleport', x: 1, y: 2 }],
    ['companion:drag far off any screen', 'companion:drag', { phase: 'move', x: 1e9, y: 0 }],
    ['bubble:layout with a negative height', 'bubble:layout', { height: -5 }],
    ['bubble:layout with a fractional height', 'bubble:layout', { height: 10.5 }],
    ['bubble:layout with extra fields (e.g. smuggled bounds)', 'bubble:layout', { height: 100, x: 0, y: 0 }],
    ['bubble:compose without a boolean', 'bubble:compose', { open: 'yes' }],
    ['task:open with an extra key', 'task:open', { taskId: 'task_00000000000000000000000000', url: 'https://evil' }],
    ['oversized chat text', 'chat:send', { text: 'x'.repeat(4001) }],
    ['extra keys', 'chat:send', { text: 'hi', grant: 'calendar.create_event' }],
    ['non-object payload', 'chat:send', 'hi'],
    ['malformed task id', 'task:control', { taskId: "task_1'; DROP TABLE tasks;--", action: 'cancel' }],
    ['unknown task action', 'task:control', { taskId: 'task_0000000001', action: 'delete' }],
    ['unknown preference', 'prefs:update', { apiKey: 'sk-secret' }],
    ['invalid display mode', 'display:set-mode', { mode: 'fullscreen' }],
    ['shell-like shortcut', 'shortcut:set', { accelerator: 'Cmd+Shift+Space; open -a Terminal' }],
    ['credential smuggled into import', 'google:import-client', { path: '/tmp/client.json' }],
    ['token passed to connect', 'google:connect', { refreshToken: 'x' }],
    ['API key passed through the renderer', 'model:import-key', { key: 'sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxx' }],
    ['model preference smuggled into clear-key', 'model:clear-key', { model: 'other' }],
    ['sheet ID smuggled into heads-up check', 'headsups:check-tab', { tabName: 'Heads-ups', spreadsheetId: 'x' }],
    ['empty heads-up tab name', 'headsups:check-tab', { tabName: '  ' }],
    ['unknown askBefore value', 'prefs:update', { askBefore: 'sometimes' }],
    ['token budget below the floor', 'prefs:update', { modelDailyTokenBudget: 5 }],
    ['uppercase/invalid choice', 'task:resolve', { taskId: 'task_0000000001', choice: 'APPROVE; rm' }],
    ['incomplete Muse settings object', 'prefs:update', { muse: { spreadsheetId: 'x' } }],
    // Voice (M6)
    ['ElevenLabs key passed through the renderer', 'voice:import-key', { key: 'sk_0123456789abcdef0123456789abcdef' }],
    ['a renderer claiming a hotkey session', 'voice:begin', { source: 'hotkey' }],
    ['audio as a plain array', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: [1, 2, 3], mime: 'audio/webm', durationMs: 1000 }],
    ['oversized audio', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: new Uint8Array(5 * 1024 * 1024 + 1), mime: 'audio/webm', durationMs: 1000 }],
    ['empty audio', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: new Uint8Array(0), mime: 'audio/webm', durationMs: 1000 }],
    ['an audio file path instead of bytes', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: '/tmp/a.webm', mime: 'audio/webm', durationMs: 1000 }],
    ['an unknown audio type', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: new Uint8Array(10), mime: 'video/mp4', durationMs: 1000 }],
    ['a recording longer than the cap', 'voice:transcribe', { sessionId: 'voice_abc_1', audio: new Uint8Array(10), mime: 'audio/webm', durationMs: 120_000 }],
    ['a malformed session id', 'voice:transcribe', { sessionId: '../x', audio: new Uint8Array(10), mime: 'audio/webm', durationMs: 1000 }],
    ['text to speak sent by the renderer', 'voice:stop', { text: 'say this' }],
    ['text smuggled into the preview', 'voice:preview', { text: 'say this instead' }],
    ['an app path smuggled into the app list refresh', 'desktop:refresh-apps', { path: '/bin/sh' }],
    ['a save path chosen by the renderer', 'app:export-diagnostics', { path: '/tmp/x.zip' }],
    ['a pre-confirmed delete', 'app:delete-all-data', { confirmed: true }],
    ['a login item with a custom path', 'app:set-login-item', { open: true, path: '/bin/sh' }],
    ['shell-like push-to-talk shortcut', 'voice:set-ptt', { accelerator: 'Alt+Space; say hi' }],
    ['voice settings without a voice model', 'prefs:update', { voice: { speakReplies: true } }],
    // Routines (D-070)
    ['routines smuggled into a preference patch (approval belongs to the runtime)', 'prefs:update', { routines: { items: [], deadlineMinutes: 10 } }],
    ['an approval sent by the renderer', 'routines:update', { op: 'save', approve: true, draft: { id: null, name: 'x', enabled: true, triggers: ['go'], steps: [], approval: { stepsHash: 'a'.repeat(28), approvedAt: '2026-12-03T00:00:00.000Z' } } }],
    ['an unknown routine command', 'routines:update', { op: 'run_shell', id: 'rt_ab' }],
    ['a malformed routine id', 'routines:run', { id: '../rt' }],
    // Focus guard (D-074)
    ['a focus rule with an unknown kind', 'focus:update', { op: 'add', site: 'youtube.com', kind: 'forever' }],
    ['a focus session longer than 12 hours', 'focus:update', { op: 'start_session', sites: ['youtube.com'], minutes: 100_000 }],
    ['a script smuggled into a focus op', 'focus:update', { op: 'end_session', script: 'tell application "Finder"' }],
    ['a renderer-chosen URL to close', 'focus:block', { action: 'close_tab', url: 'https://youtube.com/' }],
    ['a "for school" reason over 200 characters', 'focus:block', { action: 'school', reason: 'x'.repeat(201) }],
    ['an empty "for school" reason', 'focus:block', { action: 'school', reason: '   ' }],
    ['a renderer-chosen snooze length', 'focus:block', { action: 'snooze', minutes: 60 }],
    // Spotify (D-065)
    ['a malformed Spotify Client ID', 'spotify:set-client', { clientId: 'abc; rm -rf ~' }],
    ['a Spotify client secret smuggled in', 'spotify:set-client', { clientId: '0123456789abcdef0123456789abcdef', clientSecret: 'shh' }],
    ['Spotify tokens passed through the renderer', 'spotify:connect', { accessToken: 'BQD…' }],
    ['a Spotify disconnect without saying what to forget', 'spotify:disconnect', {}],
  ])('rejects %s without calling any handler', async (_label, channel, payload) => {
    const { handlers, dispatch } = setup();
    const res = await dispatch(channel, trusted, payload);
    expect(res.ok).toBe(false);
    for (const h of Object.values(handlers)) expect(h).not.toHaveBeenCalled();
  });

  it.each([
    ['remote web page', 'https://evil.example/index.html'],
    ['other local file', 'file:///tmp/evil.html'],
    ['missing frame', null],
  ])('rejects requests from an untrusted sender: %s', async (_label, url) => {
    const { handlers, dispatch } = setup();
    const res = await dispatch('chat:send', { senderFrame: url ? { url } : null }, { text: 'hi' });
    expect(res).toEqual({ ok: false, error: 'Untrusted sender' });
    expect(handlers['chat:send']).not.toHaveBeenCalled();
  });

  it('accepts the dev server origin only in dev configuration', () => {
    const check = makeTrustedUrlCheck(null, 'http://localhost:5173');
    expect(check('http://localhost:5173/?view=chat')).toBe(true);
    expect(check('http://localhost:5174/')).toBe(false);
    expect(check('file:///anything')).toBe(false);
  });

  it('accepts in-memory audio bytes and tells the handler which window sent them', async () => {
    const { handlers, dispatch } = setup();
    const audio = new Uint8Array([1, 2, 3]);
    const res = await dispatch('voice:transcribe', { ...trusted, sender: { id: 7 } }, { sessionId: 'voice_mj3k2_1', audio, mime: 'audio/webm;codecs=opus', durationMs: 1500 });
    expect(res.ok).toBe(true);
    expect(handlers['voice:transcribe']).toHaveBeenCalledWith({ sessionId: 'voice_mj3k2_1', audio, mime: 'audio/webm;codecs=opus', durationMs: 1500 }, { senderId: 7 });
  });

  it('wraps handler exceptions in a sanitized envelope', async () => {
    const { handlers, dispatch } = setup();
    handlers['state:get'].mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await dispatch('state:get', trusted, {})).toEqual({ ok: false, error: 'boom' });
  });
});

describe('main ⇄ runtime and job payloads', () => {
  it('rejects malformed runtime messages', () => {
    expect(MainToRuntime.safeParse({ type: 'request', id: 1, request: { method: 'sql.exec', params: { sql: 'DELETE FROM tasks' } } }).success).toBe(false);
    expect(MainToRuntime.safeParse({ type: 'request', id: -1, request: { method: 'snapshot', params: {} } }).success).toBe(false);
    expect(MainToRuntime.safeParse({ type: 'desktop.response', id: 1, result: { ok: true } }).success).toBe(false);
    expect(RuntimeToMain.safeParse({ type: 'desktop.request', id: 1, request: { tool: 'run_shell', cmd: 'ls' } }).success).toBe(false);
    expect(MainToRuntime.safeParse({ type: 'request', id: 1, request: { method: 'snapshot', params: {} } }).success).toBe(true);
  });

  it('rejects invalid agent jobs and results', () => {
    const job = {
      taskId: 'task_00000001', stepId: 'step_00000001', capability: 'calendar.create_event', input: {},
      connectionId: 'demo-calendar', permissionGrantIds: [], idempotencyKey: 'a'.repeat(64), deadlineAt: '2026-01-01T00:00:00.000Z',
    };
    expect(AgentJob.safeParse(job).success).toBe(true);
    expect(AgentJob.safeParse({ ...job, capability: 'calendar.create_event; rm' }).success).toBe(false);
    expect(AgentJob.safeParse({ ...job, idempotencyKey: 'short' }).success).toBe(false);
    expect(AgentJob.safeParse({ ...job, taskId: 'not-a-task' }).success).toBe(false);
    expect(AgentResult.safeParse({ kind: 'completed', output: 1, receipts: [{ operationId: 'x' }] }).success).toBe(false);
    expect(AgentResult.safeParse({ kind: 'done' }).success).toBe(false);
  });
});
