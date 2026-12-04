/** Deterministic routing (M8 Part 3, D-069). */
import { describe, expect, it } from 'vitest';
import { ClaudeProvider, ROUTE_YOURSELF, type PlanContext } from '../../src/agents/model-planner';
import { asksWhichConstruct, desktopStepFromText, mergeByConstruct, routePlan, routeStep } from '../../src/agents/routing';
import { DEFAULT_MUSE_SETTINGS } from '../../src/shared/muse';
import type { PlannerStep } from '../../src/shared/model';
import { DEFAULT_ROUTING_RULES, matchConstructs, namedConstruct, phraseMatches, routeWords, RoutingRule, singleConstruct } from '../../src/shared/routing';
import { DEFAULT_PREFERENCES, type Preferences } from '../../src/shared/schemas';
import { FakeModel, oneStep } from '../fake-model';
import { FakeDesktop, seqBytes } from '../helpers';

const T = DEFAULT_ROUTING_RULES;
const step = (p: Partial<PlannerStep>): PlannerStep => ({ agent: 'muse', capability: 'read', instruction: 'look it up', effect: 'read', needs_user_reason: null, ...p });
const SHEET = { ...DEFAULT_MUSE_SETTINGS, spreadsheetId: 'FAKEsheetID_0123456789abcdef', sheetName: 'Queue', museEmail: 'muse@muse.example', senderEmail: 'me@example.com' };
const PREFS: Preferences = { ...DEFAULT_PREFERENCES, liveMode: true, muse: SHEET };

function ctx(text: string, over: Partial<PlanContext> = {}): PlanContext {
  return {
    text,
    history: [],
    prefs: PREFS,
    now: new Date('2026-12-03T18:00:00Z'),
    randomBytes: seqBytes(),
    bridgeReady: async () => ({ ok: true }),
    desktop: { resolve: (r) => new FakeDesktop().resolve(r), preferredBrowser: null },
    modelAllowed: () => null,
    recordUsage: () => {},
    ...over,
  };
}

describe('the routing table', () => {
  it('matches whole words, plain plurals and placeholders; not substrings', () => {
    expect(routeWords("What's due on Canvas's HW-3?")).toEqual(["what's", 'due', 'on', "canvas's", 'hw', '3']);
    expect(phraseMatches('quiz', routeWords('any quizzes this week'))).toBe(true);
    expect(phraseMatches('grade', routeWords('my grades'))).toBe(true);
    expect(phraseMatches('ed', routeWords('education news'))).toBe(false);
    expect(phraseMatches('ed', routeWords('anything new on Ed?'))).toBe(true);
    expect(phraseMatches('open <app>', routeWords('open spotify'))).toBe(true);
    expect(phraseMatches('open <app>', routeWords('is the library open'))).toBe(false);
    expect([...matchConstructs('check canvas and email my TA', T).keys()].sort()).toEqual(['instinct', 'muse']);
    expect(singleConstruct('check canvas and email my TA', T)).toBeNull();
    expect(singleConstruct("what's the weather tomorrow", T)).toEqual({ construct: 'muse', phrases: ['weather'] });
    expect(singleConstruct('tell me a joke', T)).toBeNull();
  });

  it('accepts only well-formed rules', () => {
    expect(RoutingRule.safeParse({ phrase: '  Office Hours ', construct: 'instinct' })).toMatchObject({ success: true, data: { phrase: 'office hours' } });
    expect(RoutingRule.safeParse({ phrase: 'launch <app>', construct: 'desktop' }).success).toBe(true);
    for (const phrase of ['', 'a<b', 'rm -rf /', '<app> open', 'x'.repeat(61)]) expect(RoutingRule.safeParse({ phrase, construct: 'muse' }).success).toBe(false);
    expect(RoutingRule.safeParse({ phrase: 'canvas', construct: 'stella' }).success).toBe(false);
  });

  it('knows a construct the user named', () => {
    expect(namedConstruct('Ask Seori to check my Canvas grades')).toBe('muse');
    expect(namedConstruct("have sera's agent look")).toBe('instinct');
    expect(namedConstruct('Sera and Seori both')).toBeNull();
    expect(namedConstruct('check canvas')).toBeNull();
  });
});

describe('the table overrides the model', () => {
  it("one construct in the step's request wins over the model's choice, and the disagreement is noted", () => {
    const r = routeStep(step({ agent: 'muse', instruction: 'Check Canvas for new announcements in CSE 311.' }), 'anything new for 311?', T);
    expect(r.step).toMatchObject({ agent: 'instinct', capability: 'read', instruction: 'Check Canvas for new announcements in CSE 311.' });
    expect(r.notes[0]).toMatch(/Routed to Sera \(Instinct\) instead of the model's Seori \(Muse\).*"canvas", "announcement"/);
    // The user's text decides when the step's request matches nothing.
    expect(routeStep(step({ agent: 'instinct', instruction: 'Find a good place for dinner' }), 'book a restaurant for friday', T).step.agent).toBe('muse');
  });

  it("ambiguous or unmatched text keeps the model's choice", () => {
    expect(routeStep(step({ agent: 'instinct', instruction: 'Check my schedule for the exam' }), 'schedule and exam', T)).toEqual({ step: step({ agent: 'instinct', instruction: 'Check my schedule for the exam' }), notes: [] });
    const s = step({ agent: 'muse', instruction: 'Tell me something fun' });
    expect(routeStep(s, 'surprise me', T)).toEqual({ step: s, notes: [] });
    // "open canvas": desktop and instinct both match → the model decides.
    const d = step({ agent: 'desktop', capability: 'open_url', instruction: 'https://canvas.uw.edu' });
    expect(routeStep(d, 'open canvas', T).step).toBe(d);
  });

  it('a construct the user named still wins', () => {
    const s = step({ agent: 'muse', instruction: 'Check my Canvas grades for CSE 311' });
    const r = routeStep(s, 'Ask Seori to check my Canvas grades', T);
    expect(r.step).toBe(s);
    expect(r.notes[0]).toMatch(/Kept Seori \(Muse\) because you named it/);
  });

  it('a step the table says is a desktop action becomes one, read from the words', () => {
    expect(routeStep(step({ agent: 'muse', instruction: 'Play lofi beats on Spotify' }), 'play lofi beats', T).step).toMatchObject({ agent: 'desktop', capability: 'play_spotify', instruction: 'lofi beats' });
    expect(desktopStepFromText('open Visual Studio Code')).toMatchObject({ capability: 'open_app', instruction: 'Visual Studio Code' });
    expect(desktopStepFromText('open example.com')).toMatchObject({ capability: 'open_url', instruction: 'https://example.com/' });
    expect(desktopStepFromText('incognito window with reddit.com please')).toMatchObject({ capability: 'open_private', instruction: 'url=https://reddit.com/; browser=' });
  });

  it('a desktop step the table says belongs to an agent becomes a read-only look, with your words', () => {
    const r = routeStep(step({ agent: 'desktop', capability: 'open_url', instruction: 'https://gradescope.com' }), "what's due on gradescope this week", T);
    expect(r.step).toEqual({ agent: 'instinct', capability: 'read', instruction: "what's due on gradescope this week", effect: 'read', needs_user_reason: null });
  });

  it('an unknown capability is never "repaired" by routing (the planner refuses it)', () => {
    const s = step({ agent: 'desktop', capability: 'read', instruction: 'look up' });
    expect(routeStep(s, 'check canvas', T).step).toBe(s);
  });

  it('same-construct steps merge into one numbered request: one row and one doorbell per construct', () => {
    const merged = routePlan(
      [
        step({ agent: 'muse', instruction: "Today's calendar." }),
        step({ agent: 'instinct', instruction: 'Gradescope due dates.' }),
        step({ agent: 'muse', instruction: 'Top news.', effect: 'read' }),
        step({ agent: 'desktop', capability: 'open_app', instruction: 'Spotify' }),
      ],
      'catch me up',
      T,
    );
    expect(merged.map((m) => `${m.step.agent}:${m.step.capability}`)).toEqual(['muse:read', 'instinct:read', 'desktop:open_app']);
    expect(merged[0]!.step.instruction).toBe("Please do these 2 requests. Answer each under its own numbered heading.\n1. Today's calendar.\n2. Top news.");
    expect(merged[0]!.notes.at(-1)).toMatch(/Merged 2 requests for Seori/);
    // A merged request is as strong as its strongest part.
    const mixed = mergeByConstruct([{ step: step({ capability: 'act', effect: 'write_external', instruction: 'Book it.' }), notes: [] }, { step: step({ instruction: 'Find it.' }), notes: [] }]);
    expect(mixed).toHaveLength(1);
    expect(mixed[0]!.step).toMatchObject({ capability: 'act', effect: 'write_external' });
  });
});

describe('"which agent?" replies', () => {
  it('recognizes a reply that hands routing to the user', () => {
    for (const r of ['Should I ask Sera or Seori?', 'Which agent should handle this?', 'Do you want Muse or Instinct to look?', 'Happy to! Which construct would you like me to use?']) expect(asksWhichConstruct(r)).toBe(true);
    for (const r of ['Which course do you mean?', 'Asking Sera to look.', 'Want me to check the midterm or the final?', 'Seori will add it. Anything else?']) expect(asksWhichConstruct(r)).toBe(false);
  });

  it('triggers one re-plan with "Route it yourself."; the second answer is used and the rejection is noted', async () => {
    const m = new FakeModel();
    m.plans.push(FakeModel.plan({ reply: 'Should Sera or Seori handle this?', steps: [] }), FakeModel.plan(oneStep('instinct', 'read', 'List what is due on Gradescope this week.')));
    const turn = await new ClaudeProvider(m).plan(ctx("what's due this week"));
    expect(m.requests).toHaveLength(2);
    const last = m.requests[1]!.messages;
    expect(last.at(-2)).toEqual({ role: 'assistant', content: 'Should Sera or Seori handle this?' });
    expect(last.at(-1)).toEqual({ role: 'user', content: ROUTE_YOURSELF });
    expect(turn.tasks).toHaveLength(1);
    expect(turn.tasks[0]!.title).toMatch(/^Sera: List what is due/);
    expect(turn.notes).toEqual(['The model asked which construct to use; Somi asked it to route the request itself.']);
  });

  it('if it still asks, Seori looks it up read-only; no third call', async () => {
    const m = new FakeModel();
    m.plans.push(FakeModel.plan({ reply: 'Which agent should I use?', steps: [] }), FakeModel.plan({ reply: 'Sera or Seori?', steps: [] }));
    const turn = await new ClaudeProvider(m).plan(ctx('find me something good to watch, my email is student.private@school.example'));
    expect(m.requests).toHaveLength(2);
    expect(turn.tasks).toHaveLength(1);
    expect(turn.tasks[0]!.title).toMatch(/^Muse:/);
    expect(turn.reply).toMatch(/^I'll have Seori look into that\.\n\n• Muse: .*read-only, no approval needed\.$/);
    expect(JSON.stringify(turn.tasks)).not.toContain('student.private@school.example'); // the fallback instruction is redacted
    expect(turn.notes).toHaveLength(2);
  });

  it('the table also applies to a model plan end to end (override note travels with the task)', async () => {
    const m = new FakeModel();
    m.plans.push(FakeModel.plan(oneStep('muse', 'read', 'Check Canvas for new announcements.')));
    const turn = await new ClaudeProvider(m).plan(ctx('anything new?'));
    expect(turn.tasks[0]!.title).toMatch(/^Sera:/);
    expect(turn.tasks[0]!.notes?.[0]).toMatch(/Routed to Sera/);
  });

  it('an edited table is what applies (Settings)', async () => {
    const m = new FakeModel();
    m.plans.push(FakeModel.plan(oneStep('muse', 'read', 'When are office hours for CSE 311?')));
    const prefs = { ...PREFS, routing: { rules: [...T, { phrase: 'office hours', construct: 'instinct' as const }] } };
    const turn = await new ClaudeProvider(m).plan(ctx('office hours?', { prefs }));
    expect(turn.tasks[0]!.title).toMatch(/^Sera:/);
  });
});
