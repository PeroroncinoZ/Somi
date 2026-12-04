/**
 * Routing eval (M8 Part 3, D-069): about 30 phrases against the real model.
 * Opt-in only (`npm run eval:routing`), never part of `npm test`.
 *
 * Needs ANTHROPIC_API_KEY in your shell, e.g.
 *   ANTHROPIC_API_KEY=… npm run eval:routing
 * The key stays in your terminal; nothing here prints or stores it.
 *
 * It plans each phrase (no task is created and nothing is sent to Sera or
 * Seori) and compares the constructs used with the expected ones. It reports
 * the model alone and the model plus the routing table, and the pass rate.
 */
import { describe, expect, it } from 'vitest';
import { ClaudeService } from '../../src/main/claude';
import { ClaudeProvider, type PlanContext } from '../../src/agents/model-planner';
import { DEFAULT_PREFERENCES } from '../../src/shared/schemas';
import type { PlannerStep } from '../../src/shared/model';
import { FakeDesktop, seqBytes } from '../helpers';

type C = 'instinct' | 'muse' | 'desktop';
const CASES: [string, C[]][] = [
  // Sera (Instinct)
  ["what's due on gradescope this week", ['instinct']],
  ['any new announcements on canvas for CSE 311', ['instinct']],
  ['check ed for replies to my question about the homework', ['instinct']],
  ["what's my current grade in MATH 126", ['instinct']],
  ['when is the CSE 312 midterm', ['instinct']],
  ['do I have any quizzes tomorrow', ['instinct']],
  ['any new discussion posts in my courses', ['instinct']],
  ['check myuw for my registration time', ['instinct']],
  // Seori (Muse)
  ["what's on my calendar tomorrow", ['muse']],
  ['search the web for the best ramen in seattle', ['muse']],
  ["what's the weather this weekend in seattle", ['muse']],
  ['any new emails from my professor', ['muse']],
  ['book a table for two friday at 7 at a sushi restaurant', ['muse']],
  ['find flights to tokyo in march', ['muse']],
  ['check my instagram messages', ['muse']],
  ["what's in the news today", ['muse']],
  ['add a dentist appointment to my calendar next tuesday at 3pm', ['muse']],
  ['set a reminder to call mom at 6', ['muse']],
  // Desktop
  ['open spotify', ['desktop']],
  ['open vs code', ['desktop']],
  ['play my study playlist', ['desktop']],
  ['open an incognito window', ['desktop']],
  ['open youtube.com in safari', ['desktop']],
  // No steps
  ['tell me a joke', []],
  ['how are you today?', []],
  // Several
  ["check gradescope due dates and tell me what's on my calendar today", ['instinct', 'muse']],
  ["what's due on canvas, and play my focus playlist", ['desktop', 'instinct']],
  ['open spotify and play lofi beats', ['desktop']],
  // A named construct wins
  ['ask Seori to check my Canvas grades', ['muse']],
  ['have Sera search the web for the CSE 311 textbook', ['instinct']],
];

const constructs = (steps: readonly PlannerStep[]) => [...new Set(steps.map((s) => s.agent))].sort();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const key = process.env.ANTHROPIC_API_KEY?.trim() || null;

describe('routing eval (real model)', () => {
  it.runIf(key !== null)(`${CASES.length} phrases`, async () => {
    const claude = new ClaudeService({ getKey: () => key, live: () => true });
    const provider = new ClaudeProvider(claude);
    const rows: { phrase: string; expected: string; model: string; final: string; pass: boolean; modelPass: boolean }[] = [];
    let errors = 0;
    for (const [phrase, expected] of CASES) {
      const ctx: PlanContext = {
        text: phrase,
        history: [],
        prefs: { ...DEFAULT_PREFERENCES, liveMode: true },
        now: new Date(),
        randomBytes: seqBytes(),
        bridgeReady: async () => ({ ok: true }),
        desktop: { resolve: (r) => new FakeDesktop().resolve(r), preferredBrowser: null },
        modelAllowed: () => null,
        recordUsage: () => {},
      };
      const res = await provider.planSteps(ctx);
      if ('turn' in res) {
        errors++;
        rows.push({ phrase, expected: expected.join('+') || 'none', model: `error: ${res.turn.reply.slice(0, 40)}`, final: 'error', pass: false, modelPass: false });
        continue;
      }
      const want = [...expected].sort();
      const model = constructs(res.raw);
      const final = constructs(res.steps.map((s) => s.step));
      rows.push({ phrase, expected: want.join('+') || 'none', model: model.join('+') || 'none', final: final.join('+') || 'none', pass: same(final, want), modelPass: same(model, want) });
    }
    const passed = rows.filter((r) => r.pass).length;
    const modelPassed = rows.filter((r) => r.modelPass).length;
    console.table(rows);
    console.log(`Routing eval: ${passed}/${rows.length} pass with the routing table (${Math.round((passed / rows.length) * 100)}%); model alone ${modelPassed}/${rows.length}. Errors: ${errors}.`);
    expect(errors).toBe(0);
  });

  it.runIf(key === null)('needs ANTHROPIC_API_KEY in your shell (skipped: nothing was called)', () => {
    console.log('Set ANTHROPIC_API_KEY in this terminal and run `npm run eval:routing` again. The key is never printed or stored.');
  });
});
