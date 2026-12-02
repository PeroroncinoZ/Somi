import { describe, expect, it } from 'vitest';
import { composeMuseEmail, newMuseTaskId } from '../../src/adapters/muse-bridge';
import { parseMuseIntent } from '../../src/agents/muse-planner';
import { MuseTaskId, a1, classifyMuseStatus, headerProblems, parseSpreadsheetId, rowFromRange } from '../../src/shared/muse';
import { seqBytes } from '../helpers';

describe('Muse bridge helpers', () => {
  it('parses spreadsheet links and IDs', () => {
    expect(parseSpreadsheetId('https://docs.google.com/spreadsheets/d/1AbC_def-GHIjklMNOpqrSTUvwxyz012/edit#gid=0')).toBe('1AbC_def-GHIjklMNOpqrSTUvwxyz012');
    expect(parseSpreadsheetId('1AbC_def-GHIjklMNOpqrSTUvwxyz012')).toBe('1AbC_def-GHIjklMNOpqrSTUvwxyz012');
    expect(parseSpreadsheetId('https://evil.example/?q=1')).toBeNull();
  });

  it('quotes sheet names and extracts single-row ranges only', () => {
    expect(a1("Bob's Queue", 'A1:F1')).toBe("'Bob''s Queue'!A1:F1");
    expect(rowFromRange("'Somi Task Queue'!A7:F7")).toBe(7);
    expect(rowFromRange("'Q'!A7:F9")).toBeNull();
    expect(rowFromRange("'Q'!A1:F1")).toBeNull(); // header row is never a task row
  });

  it('validates the header exactly', () => {
    expect(headerProblems(['task_id', 'assigned_to', 'instruction', 'status', 'result', 'completed_at'])).toEqual([]);
    expect(headerProblems(['Task_ID ', 'assigned_to', 'instruction', 'status', 'result', 'completed_at'])).toEqual([]);
    expect(headerProblems(['task', 'assigned_to'])).toHaveLength(5);
  });

  it('classifies statuses without guessing', () => {
    expect(classifyMuseStatus('')).toBe('waiting');
    expect(classifyMuseStatus('In Progress')).toBe('waiting');
    expect(classifyMuseStatus('Completed')).toBe('completed');
    expect(classifyMuseStatus('needs-user-input')).toBe('needs_input');
    expect(classifyMuseStatus('ERROR')).toBe('failed');
    expect(classifyMuseStatus('probably done')).toBe('unknown');
  });

  it('generates unique, well-formed task IDs', () => {
    const bytes = seqBytes();
    const ids = new Set(Array.from({ length: 50 }, () => newMuseTaskId(new Date('2026-11-28T10:00:00Z'), bytes)));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(MuseTaskId.safeParse(id).success).toBe(true);
  });

  it('matches Muse intents deterministically', () => {
    expect(parseMuseIntent('Test Muse connection')).toEqual({ kind: 'connection_test' });
    expect(parseMuseIntent('muse connection test')).toEqual({ kind: 'connection_test' });
    expect(parseMuseIntent('Ask Muse to summarize my notes')).toEqual({ kind: 'general', instruction: 'summarize my notes' });
    expect(parseMuseIntent('muse: draft a reply')).toEqual({ kind: 'general', instruction: 'draft a reply' });
    expect(parseMuseIntent('Ask Muse to ' + 'x'.repeat(3000))).toMatchObject({ kind: 'invalid' });
    expect(parseMuseIntent('Show a demo exam task')).toBeNull();
  });

  it('email names the task ID, row link and reply protocol', () => {
    const body = composeMuseEmail(
      { museTaskId: 'SOMI-20261128-ABCDEFGH', kind: 'general', instruction: 'Do X', spreadsheetId: 's', sheetName: 'Q', museEmail: 'm@x.co', senderEmail: 'me@x.co', pollIntervalSec: 60, expiryHours: 24 },
      5,
      'https://docs.google.com/spreadsheets/d/s/edit#gid=1&range=A5:F5',
    );
    expect(body).toContain('SOMI-20261128-ABCDEFGH');
    expect(body).toContain('range=A5:F5');
    expect(body).toMatch(/status: completed, failed, or needs_input/);
    expect(body).toMatch(/Do not change other rows/);
  });
});
