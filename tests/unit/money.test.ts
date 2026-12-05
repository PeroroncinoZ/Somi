/**
 * M10 Part B (D-075): bank viewing is a normal read; money actions always ask.
 */
import { describe, expect, it } from 'vitest';
import { moneyGuard, tierFor } from '../../src/agents/capabilities';
import { NO_NUMBERS_CLAUSE, rowInstruction } from '../../src/adapters/muse-bridge';
import { isMoneyCommand, mentionsBanking, mentionsMoney, moneyCardLine, moneyDetails } from '../../src/shared/money';
import { DEFAULT_ROUTING_RULES, singleConstruct } from '../../src/shared/routing';
import { routineMoneyProblem, RoutineStep } from '../../src/shared/routines';
import { DEFAULT_PREFERENCES, type Preferences } from '../../src/shared/schemas';
import type { PlannerStep } from '../../src/shared/model';

const MODES = ['important', 'every_agent_task', 'never'] as const;
const prefs = (askBefore: Preferences['askBefore']): Preferences => ({ ...DEFAULT_PREFERENCES, askBefore });
const step = (p: Partial<PlannerStep>): PlannerStep => ({ agent: 'instinct', capability: 'read', instruction: 'check my bank balance', effect: 'read', needs_user_reason: null, ...p });

const BANK_READS = ['check my bank balance', 'show my payments this month', 'any deposits this week?', "last month's statement"];
const MORE_READS = ['list deposits', 'what did I pay for groceries', 'how much did I transfer last month', "what's my checking balance?", 'show my Venmo transactions', 'show my transfer history', '¿cuánto pagué el mes pasado?'];
const COMMANDS = [
  'pay my rent',
  'send $20 to Alex',
  'transfer $100 to savings',
  'pay my credit card bill',
  'send $20 to Alex on Zelle',
  'Log in to the bank and pay my electric bill.',
  'Can you transfer 50 dollars to my savings account?',
  'Zelle Alex $20',
  'buy 2 shares of AAPL',
  'close my savings account',
  'paga mi renta',
  'transfiere 100 dólares a mi cuenta de ahorros',
  'Please do these 2 requests.\n1. Bank: check my balance\n2. Bank: pay my rent',
];

describe('money commands vs read phrasing', () => {
  it.each(COMMANDS)('"%s" is a money command', (t) => expect(isMoneyCommand(t)).toBe(true));
  it.each([...BANK_READS, ...MORE_READS])('"%s" stays a read', (t) => expect(isMoneyCommand(t)).toBe(false));

  it('mentionsMoney catches any money word (for steps that change something) and not ordinary requests', () => {
    expect(mentionsMoney('show my payments')).toBe(true);
    expect(mentionsMoney('Book a table and pay the deposit')).toBe(true);
    expect(mentionsMoney('envía dinero a mi hermana')).toBe(true);
    expect(mentionsMoney('post my question on Ed about lecture 4')).toBe(false);
    expect(mentionsMoney('add the midterm to my calendar')).toBe(false);
  });

  it('reads the amount and destination when they are stated', () => {
    expect(moneyDetails('send $20 to Alex on Zelle')).toEqual({ amount: '$20', destination: 'Alex' });
    expect(moneyDetails('transfer $100 to savings')).toEqual({ amount: '$100', destination: 'savings' });
    expect(moneyDetails('pay my credit card bill')).toEqual({ amount: null, destination: 'credit card bill' });
    expect(moneyDetails('envía 20 dólares a Alex')).toEqual({ amount: '20 dólares', destination: 'Alex' });
    expect(moneyCardLine({ amount: '$20', destination: 'Alex' })).toBe('Money action, always asks. Amount: $20. To: Alex.');
    expect(moneyCardLine({ amount: null, destination: null })).toBe('Money action, always asks.');
  });
});

describe('tiers (D-075)', () => {
  it.each(BANK_READS)('"%s" as instinct read is AUTO under important and never; every_agent_task still asks', (t) => {
    const s = step({ instruction: t });
    expect(tierFor(s, prefs('important'), undefined, t)).toBe('auto');
    expect(tierFor(s, prefs('never'), undefined, t)).toBe('auto');
    expect(tierFor(s, prefs('every_agent_task'), undefined, t)).toBe('ask');
  });

  it.each(['pay my credit card bill', 'send $20 to Alex on Zelle'])('"%s" asks in every mode, including never', (t) => {
    for (const mode of MODES) {
      expect(tierFor(step({ capability: 'act', instruction: t, effect: 'write_external' }), prefs(mode), undefined, t)).toBe('ask');
      // Mislabelled as a read: still asks.
      expect(tierFor(step({ instruction: t }), prefs(mode), undefined, t)).toBe('ask');
    }
  });

  it("a change step asks when only the user's words mention money", () => {
    const s = step({ agent: 'muse', capability: 'act', instruction: 'Handle the electricity bill on the utility site', effect: 'write_external' });
    expect(tierFor(s, prefs('never'), undefined, 'can you pay my electric bill')).toBe('ask');
    expect(tierFor(s, prefs('never'), undefined, 'can you handle my electric bill')).toBe('auto');
  });

  it('a mislabelled read becomes act + write_external; read phrasing is untouched', () => {
    const caught = moneyGuard(step({ instruction: 'Send $20 to Alex on Zelle.' }), 'send alex 20 bucks on zelle');
    expect(caught.relabelled).toBe(true);
    expect(caught.step).toMatchObject({ capability: 'act', effect: 'write_external' });
    expect(caught.money).toEqual({ amount: '$20', destination: 'Alex' });
    for (const t of [...BANK_READS, ...MORE_READS]) {
      const g = moneyGuard(step({ instruction: t }), t);
      expect(g).toMatchObject({ relabelled: false, money: null });
      expect(g.step.capability).toBe('read');
    }
  });

  it('desktop steps and the course-date workflow are never money actions', () => {
    expect(moneyGuard({ agent: 'desktop', capability: 'open_url', instruction: 'https://pay.example.com', effect: 'read', needs_user_reason: null }, 'pay my bill').money).toBeNull();
    expect(moneyGuard(step({ capability: 'course_date_to_calendar', instruction: 'course=ECON 200; item=midterm' }), 'buy').money).toBeNull();
  });
});

describe('routing table → Sera for bank words', () => {
  it.each(["what's my checking account balance", 'show my bank statement', 'recent credit card charges', 'my spending this month', 'any deposit today', 'list my transactions', 'my savings'])(
    '"%s" → instinct',
    (t) => expect(singleConstruct(t, DEFAULT_ROUTING_RULES)?.construct).toBe('instinct'),
  );

  it('no bank word is also a Seori word, and plain "checking" is not one (it would grab "checking out")', () => {
    const muse = new Set(DEFAULT_ROUTING_RULES.filter((r) => r.construct === 'muse').map((r) => r.phrase));
    for (const w of ['bank', 'banking', 'balance', 'statement', 'transactions', 'checking account', 'savings', 'credit card', 'charges', 'deposit', 'spending']) {
      expect(DEFAULT_ROUTING_RULES).toContainEqual({ phrase: w, construct: 'instinct' });
      expect(muse.has(w)).toBe(false);
    }
    expect(singleConstruct("what's worth checking out in seattle", DEFAULT_ROUTING_RULES)).toBeNull();
  });
});

describe("Sera's row for bank requests", () => {
  it('adds the no-numbers clause to bank, card, balance or statement requests only', () => {
    const id = 'SOMI-20261205-ABCDEFGH';
    for (const t of [...BANK_READS, 'list my credit card charges', 'what did I spend on food this week']) {
      expect(rowInstruction({ agent: 'instinct', museTaskId: id, instruction: t, readOnly: true })).toContain(NO_NUMBERS_CLAUSE);
    }
    expect(rowInstruction({ agent: 'instinct', museTaskId: id, instruction: 'list Gradescope due dates', readOnly: true })).not.toContain(NO_NUMBERS_CLAUSE);
    expect(rowInstruction({ agent: 'instinct', museTaskId: id, kind: 'connection_test', instruction: 'Connection test' })).not.toContain(NO_NUMBERS_CLAUSE);
    expect(mentionsBanking('when is the CSE 311 midterm')).toBe(false);
  });
});

describe('routines', () => {
  it('a money step can never be saved in a routine; read phrasing can', () => {
    const money = RoutineStep.parse({ agent: 'instinct', capability: 'read', instruction: 'pay my credit card bill', label: null });
    const zelle = RoutineStep.parse({ agent: 'muse', capability: 'read', instruction: 'send $20 to Alex on Zelle', label: null });
    const read = RoutineStep.parse({ agent: 'instinct', capability: 'read', instruction: 'show my payments this month', label: 'Bank' });
    expect(routineMoneyProblem([read, money])).toMatch(/^Step 2 moves or spends money\. Money actions always ask/);
    expect(routineMoneyProblem([zelle])).toMatch(/^Step 1 /);
    expect(routineMoneyProblem([read])).toBeNull();
  });
});
