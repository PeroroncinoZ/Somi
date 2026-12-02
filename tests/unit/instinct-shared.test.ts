import { describe, expect, it } from 'vitest';
import { MuseScope, instinctWakeMessage, rowInstruction } from '../../src/adapters/muse-bridge';
import { parseBridgeIntent } from '../../src/agents/muse-planner';

const BASE = {
  museTaskId: 'SOMI-20261201-ABCDEFGH',
  kind: 'general' as const,
  instruction: 'check Gradescope',
  spreadsheetId: 'FAKEsheetID_0123456789abcdef',
  sheetName: 'Queue',
  pollIntervalSec: 60,
  expiryHours: 24,
};

describe('Instinct bridge contracts', () => {
  it('routes Instinct/Sera phrases to instinct and leaves Muse phrases alone', () => {
    expect(parseBridgeIntent('Test Instinct connection')).toEqual({ agent: 'instinct', intent: { kind: 'connection_test' } });
    expect(parseBridgeIntent('test sera')).toEqual({ agent: 'instinct', intent: { kind: 'connection_test' } });
    expect(parseBridgeIntent('Ask Sera to check Ed for the midterm date')).toEqual({ agent: 'instinct', intent: { kind: 'general', instruction: 'check Ed for the midterm date' } });
    expect(parseBridgeIntent('instinct: list my Canvas due dates')).toEqual({ agent: 'instinct', intent: { kind: 'general', instruction: 'list my Canvas due dates' } });
    expect(parseBridgeIntent('Ask Sera to ' + 'x'.repeat(3000))).toMatchObject({ agent: 'instinct', intent: { kind: 'invalid' } });
    expect(parseBridgeIntent('Ask Muse to summarize')).toEqual({ agent: 'muse', intent: { kind: 'general', instruction: 'summarize' } });
    expect(parseBridgeIntent('Ask Serafina to help')).toBeNull();
  });

  it('scopes stored before Instinct support load as Muse; Instinct scopes never carry email addresses', () => {
    const legacy = MuseScope.parse({ ...BASE, museEmail: 'muse@muse.example', senderEmail: 'me@example.com' });
    expect(legacy.agent).toBe('muse');
    expect(MuseScope.safeParse({ ...BASE }).success).toBe(false); // Muse without addresses
    expect(MuseScope.safeParse({ ...BASE, agent: 'instinct' }).success).toBe(true);
    expect(MuseScope.safeParse({ ...BASE, agent: 'instinct', museEmail: 'muse@muse.example' }).success).toBe(false);
    expect(MuseScope.safeParse({ ...BASE, agent: 'grok' }).success).toBe(false);
  });

  it('Instinct rows carry the rules; Muse rows keep the instruction as approved', () => {
    const text = rowInstruction({ agent: 'instinct', museTaskId: BASE.museTaskId, instruction: BASE.instruction });
    expect(text).toMatch(/not "pending", do nothing/);
    expect(text).toMatch(/"waiting for Duo"/);
    expect(text).toMatch(/Never write passwords, Duo codes/);
    expect(text).toMatch(/Check the live site now.*do not reuse results from earlier.*include the time you checked/);
    expect(text.endsWith('Task: check Gradescope')).toBe(true);
    expect(rowInstruction({ agent: 'muse', museTaskId: BASE.museTaskId, instruction: BASE.instruction })).toBe('check Gradescope');
    expect(instinctWakeMessage(BASE.museTaskId, 'https://docs.google.com/x')).toBe(
      'Somi task SOMI-20261201-ABCDEFGH. Row: https://docs.google.com/x — follow the instruction in that row.',
    );
  });
});
