/**
 * M10 Part A (D-076) through the engine, with a fake model: the reply
 * language follows the user, is sent with the user turn, and survives a
 * restart. Fixtures only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/runtime/clock';
import { sequentialIds } from '../../src/runtime/ids';
import type { Runtime } from '../../src/runtime/runtime';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import { FakeGoogle, SHEET_ID, TAB } from '../fake-google';
import { FakeMessages } from '../fake-messages';
import { FakeModel, oneStep } from '../fake-model';
import { openLiveRuntime, tempDir } from '../helpers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((c) => c()));
const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: SHEET_ID, sheetName: TAB, museEmail: 'muse@muse.example', senderEmail: 'me@example.com' };

function setup(dir?: string) {
  const own = dir ? null : tempDir();
  if (own) cleanups.push(own.cleanup);
  const clock = new ManualClock('2026-12-05T18:00:00.000Z');
  const google = new FakeGoogle();
  const model = new FakeModel();
  const rt = openLiveRuntime(dir ?? own!.dir, clock, google, sequentialIds(), new FakeMessages(), model);
  rt.engine.updatePreferences({ muse: SHEET, instinct: { doorbell: 'imessage', handle: '+12065550123' } });
  rt.engine.start();
  return { rt, clock, google, model, dir: dir ?? own!.dir };
}

const say = (reply: string, user_language: string) => FakeModel.plan({ reply, steps: [], user_language });
const lang = (rt: Runtime) => rt.engine.snapshot().preferences.language;
/** The tag line in the last planning request's user turn. */
const lastTag = (model: FakeModel) => /<reply_language[^>]*>[a-z]+<\/reply_language>/.exec(model.requests.filter((r) => r.purpose === 'plan').at(-1)!.messages.at(-1)!.content)?.[0];

describe('typed messages', () => {
  it('"ok" and a link (model says unclear) keep the language; a clear French message switches it', async () => {
    const s = setup();
    s.model.plans.push(say('Got it.', 'unclear'));
    await s.rt.engine.handleChat('ok');
    expect(lang(s.rt).current).toBe('en');
    s.model.plans.push(say('Opening it.', 'unclear'));
    await s.rt.engine.handleChat('https://example.com');
    expect(lang(s.rt).current).toBe('en');
    s.model.plans.push(say("D'accord, je regarde ça.", 'fr'));
    await s.rt.engine.handleChat("Est-ce que tu peux me dire quand est mon prochain examen ?");
    expect(lang(s.rt).current).toBe('fr');
    // The next turn carries French with the user turn.
    s.model.plans.push(say('Bien sûr.', 'unclear'));
    await s.rt.engine.handleChat('merci');
    expect(lastTag(s.model)).toBe('<reply_language>fr</reply_language>');
    expect(lang(s.rt).current).toBe('fr');
  });

  it('the lock overrides detection and is sent as fixed', async () => {
    const s = setup();
    s.rt.engine.updatePreferences({ language: { current: 'en', lock: 'de' } });
    s.model.plans.push(say('Bien sûr.', 'fr'));
    await s.rt.engine.handleChat('Peux-tu vérifier mes notes sur Canvas, s’il te plaît ?');
    expect(lastTag(s.model)).toBe('<reply_language fixed="true">de</reply_language>');
    expect(lang(s.rt)).toEqual({ current: 'en', lock: 'de' });
  });
});

describe('voice messages', () => {
  it('Spanish at 0.9 switches before the reply is written, and the turn is fixed (the model can’t flip it)', async () => {
    const s = setup();
    s.model.plans.push(say('Claro, lo reviso.', 'en'));
    await s.rt.engine.handleChat('¿Cuándo es mi examen de química?', { voice: { language: 'spa', probability: 0.9 } });
    expect(lastTag(s.model)).toBe('<reply_language fixed="true">es</reply_language>');
    expect(lang(s.rt).current).toBe('es');
    // Then "ok" in English, spoken: unsure detection keeps Spanish.
    s.model.plans.push(say('Vale.', 'unclear'));
    await s.rt.engine.handleChat('ok', { voice: { language: 'eng', probability: 0.55 } });
    expect(lang(s.rt).current).toBe('es');
    // A full English sentence, clearly detected, switches back.
    s.model.plans.push(say('Sure.', 'en'));
    await s.rt.engine.handleChat('Actually, can you check my Gradescope due dates this week?', { voice: { language: 'eng', probability: 0.97 } });
    expect(lang(s.rt).current).toBe('en');
  });

  it('Spanish at 0.6 stays English, even when the model reads the transcript as Spanish', async () => {
    const s = setup();
    s.model.plans.push(say('Sure.', 'es'));
    await s.rt.engine.handleChat('¿Qué tiempo hace hoy?', { voice: { language: 'es', probability: 0.6 } });
    expect(lastTag(s.model)).toBe('<reply_language fixed="true">en</reply_language>');
    expect(lang(s.rt).current).toBe('en');
  });
});

describe('persistence and rows', () => {
  it('the language survives a restart', async () => {
    const s = setup();
    s.model.plans.push(say('Claro.', 'es'));
    await s.rt.engine.handleChat('Hola, ¿puedes revisar mis tareas pendientes de esta semana?');
    expect(lang(s.rt).current).toBe('es');
    await s.rt.close();
    const again = setup(s.dir);
    expect(lang(again.rt).current).toBe('es');
    await again.rt.close();
  });

  it("Sera's row stays English while Somi replies in Spanish", async () => {
    const s = setup();
    s.model.plans.push(FakeModel.plan({ ...oneStep('instinct', 'read', 'List the assignments due this week on Canvas.', 'read', 'Le pido a Sera que lo revise.'), user_language: 'es' }));
    await s.rt.engine.handleChat('¿Qué tareas tengo para esta semana en Canvas?');
    for (let i = 0; i < 4; i++) await s.rt.engine.runDueWork();
    expect(lang(s.rt).current).toBe('es');
    expect(s.google.rows).toHaveLength(1);
    expect(s.google.rows[0]![2]).toMatch(/Task: List the assignments due this week on Canvas\.\nRead only:.*\nReply in English\.$/s);
  });
});
