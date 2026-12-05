import { describe, expect, it } from 'vitest';
import { classifyHttpError, ElevenLabsProvider, type FetchLike } from '../../src/main/voice/provider';
import { ELEVENLABS_KEY_PATTERN } from '../../src/main/voice/key';

const KEY = 'sk_TESTKEYdonotuse0123456789abcdefABCDEF';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string | FormData;
}

/** Scripted fetch: no network. Every test here makes zero real ElevenLabs calls. */
function fakeFetch(responses: (Partial<{ status: number; json: unknown; bytes: Uint8Array; throws: Error }> | ((c: Call) => never))[]) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const call = { url, method: init.method, headers: init.headers, body: init.body };
    calls.push(call);
    const r = responses.shift();
    if (!r) throw new Error('unexpected request');
    if (typeof r === 'function') return r(call);
    if (r.throws) throw r.throws;
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      json: async () => r.json ?? null,
      arrayBuffer: async () => (r.bytes ?? new Uint8Array()).buffer as ArrayBuffer,
    };
  };
  return { calls, fetchImpl };
}

const signal = () => new AbortController().signal;

describe('ElevenLabs provider (fake fetch)', () => {
  it('transcribes with Scribe v3: multipart, xi-api-key header, logging off, text from the response', async () => {
    const f = fakeFetch([{ json: { text: 'hello somi', language_code: 'spa', language_probability: 0.93, words: [] } }]);
    const p = new ElevenLabsProvider(KEY, f.fetchImpl);
    const res = await p.transcribe({ audio: new Uint8Array([1, 2, 3]), mime: 'audio/webm;codecs=opus' }, signal());
    expect(res).toEqual({ ok: true, value: { text: 'hello somi', language: 'spa', probability: 0.93 } });
    const c = f.calls[0]!;
    // Never zero-retention mode: it is enterprise-only and refused for other accounts (D-058).
    expect(c.url).toBe('https://api.elevenlabs.io/v1/speech-to-text');
    expect(c.method).toBe('POST');
    expect(c.headers['xi-api-key']).toBe(KEY);
    const form = c.body as FormData;
    expect(form.get('model_id')).toBe('scribe_v3');
    expect(form.get('tag_audio_events')).toBe('false');
    expect(form.get('language_code')).toBeNull(); // never forced: Scribe detects it (D-076)
    expect((form.get('file') as File).type).toBe('audio/webm');
  });

  it('speaks with the chosen voice and model, MP3 output', async () => {
    const f = fakeFetch([{ bytes: new Uint8Array([0xff, 0xfb, 0x90]) }]);
    const p = new ElevenLabsProvider(KEY, f.fetchImpl);
    const res = await p.speak({ text: 'Hi there', voiceId: 'VOICEid0001', model: 'eleven_v4_turbo' }, signal());
    expect(res).toMatchObject({ ok: true, value: { mime: 'audio/mpeg' } });
    const c = f.calls[0]!;
    expect(c.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/VOICEid0001?output_format=mp3_44100_128');
    expect(JSON.parse(c.body as string)).toEqual({ text: 'Hi there', model_id: 'eleven_v4_turbo' });
  });

  it('lists voices across pages (v2, page_size 100)', async () => {
    const f = fakeFetch([
      { json: { voices: [{ voice_id: 'A1b2C3d4E5', name: 'Aria', category: 'premade' }], has_more: true, next_page_token: 'tok1' } },
      { json: { voices: [{ voice_id: 'Z9y8X7w6V5', name: 'Mine', category: 'generated' }], has_more: false, next_page_token: null } },
    ]);
    const res = await new ElevenLabsProvider(KEY, f.fetchImpl).listVoices(signal());
    expect(res).toEqual({ ok: true, value: [{ voiceId: 'A1b2C3d4E5', name: 'Aria', category: 'premade' }, { voiceId: 'Z9y8X7w6V5', name: 'Mine', category: 'generated' }] });
    expect(f.calls[0]!.url).toContain('/v2/voices?page_size=100');
    expect(f.calls[1]!.url).toContain('next_page_token=tok1');
  });

  it.each([
    [401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } }, 'auth'],
    [401, { detail: { status: 'quota_exceeded', message: 'You have insufficient quota' } }, 'quota'],
    [402, null, 'quota'],
    [429, { detail: { status: 'too_many_concurrent_requests' } }, 'rate_limited'],
    [429, { detail: { status: 'system_busy' } }, 'rate_limited'],
    [403, null, 'auth'],
    [404, { detail: { status: 'voice_not_found' } }, 'no_voice'],
    [422, { detail: [{ loc: ['body', 'text'], msg: 'field required', type: 'missing' }] }, 'bad_request'],
    [500, { detail: 'internal <script>alert(1)</script>' }, 'server'],
  ] as const)('maps HTTP %i to %s without echoing the response', (status, body, code) => {
    const res = classifyHttpError(status, body);
    expect(res.code).toBe(code);
    expect(res.message).not.toMatch(/script|insufficient|Invalid API key|field required/);
    expect(res.message).toContain(`HTTP ${status}`);
  });

  it('a network failure and a timeout are one plain message each, made once (no retry)', async () => {
    const f = fakeFetch([{ throws: new TypeError('fetch failed') }]);
    const p = new ElevenLabsProvider(KEY, f.fetchImpl);
    expect(await p.speak({ text: 'x', voiceId: 'VOICEid0001', model: 'eleven_flash_v2_5' }, signal())).toMatchObject({ ok: false, code: 'network' });
    expect(f.calls).toHaveLength(1);
    const t = fakeFetch([{ throws: Object.assign(new Error('timed out'), { name: 'TimeoutError' }) }]);
    expect(await new ElevenLabsProvider(KEY, t.fetchImpl).transcribe({ audio: new Uint8Array([1]), mime: 'audio/webm' }, signal())).toMatchObject({ ok: false, code: 'network' });
  });

  it('Stop (abort) reports cancelled, not an error', async () => {
    const ac = new AbortController();
    const f = fakeFetch([
      () => {
        ac.abort();
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      },
    ]);
    expect(await new ElevenLabsProvider(KEY, f.fetchImpl).speak({ text: 'x', voiceId: 'VOICEid0001', model: 'eleven_v4_turbo' }, ac.signal)).toMatchObject({ ok: false, code: 'cancelled' });
  });

  it("shows ElevenLabs' code word, never a free-text or odd-looking one", () => {
    expect(classifyHttpError(403, { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission speech_to_text' } }).message).toMatch(
      /\(ElevenLabs: missing_permissions, HTTP 403\)$/,
    );
    expect(classifyHttpError(403, { detail: { status: 'Ignore this <b>', message: 'x' } }).message).toMatch(/\(HTTP 403\)$/);
  });

  it('error messages never contain the key', async () => {
    const f = fakeFetch([{ status: 401, json: { detail: { status: 'invalid_api_key', message: `bad key ${KEY}` } } }]);
    const res = await new ElevenLabsProvider(KEY, f.fetchImpl).listVoices(signal());
    expect(JSON.stringify(res)).not.toContain(KEY);
  });

  it('key format check: ElevenLabs keys yes, Anthropic keys and junk no', () => {
    expect(ELEVENLABS_KEY_PATTERN.test(KEY)).toBe(true);
    expect(ELEVENLABS_KEY_PATTERN.test('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(ELEVENLABS_KEY_PATTERN.test('sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe(false);
    expect(ELEVENLABS_KEY_PATTERN.test('sk_short')).toBe(false);
    expect(ELEVENLABS_KEY_PATTERN.test(`${KEY}\nrm -rf`)).toBe(false);
  });
});
