import { describe, expect, it } from 'vitest';
import { checkHeadsUpTab, sameTabName } from '../../src/main/heads-up-check';
import { FakeGoogle, SHEET_ID } from '../fake-google';

const HEADER = ['time', 'title', 'details', 'source'];

describe('Settings → Check tab (heads-ups)', () => {
  it('finds the tab even when the typed name differs in case, spacing, hyphen or plural', async () => {
    for (const real of ['Heads-ups', 'Heads-Ups', 'heads ups', 'Heads-up', 'HEADSUPS']) {
      const g = new FakeGoogle();
      g.tabs.set(real, [HEADER]);
      expect(await checkHeadsUpTab(g, SHEET_ID, 'Heads-ups')).toEqual({ tabName: real, headerOk: true, problems: [] });
    }
    expect(sameTabName('Heads-up', 'heads ups')).toBe(true);
    expect(sameTabName('Heads-ups', 'Headlines')).toBe(false);
  });

  it('a real miss names the tabs that exist', async () => {
    const g = new FakeGoogle();
    g.tabs.set('Notes', [['a']]);
    await expect(checkHeadsUpTab(g, SHEET_ID, 'Heads-ups')).rejects.toThrow(/No tab named "Heads-ups" in "Somi Task Queue"\. Its tabs are: "Queue", "Notes"\./);
  });

  it('reports a wrong header with the exact tab name', async () => {
    const g = new FakeGoogle();
    g.tabs.set('Heads-up', [['when', 'title', 'details', 'source']]);
    const r = await checkHeadsUpTab(g, SHEET_ID, 'Heads-ups');
    expect(r).toMatchObject({ tabName: 'Heads-up', headerOk: false, problems: [expect.stringMatching(/Column A should be "time"/)] });
  });

  it('a sheet that cannot be opened says so (not "no tab")', async () => {
    const g = new FakeGoogle();
    g.failNext('sheets.meta', { code: 'permission' });
    await expect(checkHeadsUpTab(g, SHEET_ID, 'Heads-ups')).rejects.toThrow(/Couldn't open the task sheet \(permission\)/);
  });
});
