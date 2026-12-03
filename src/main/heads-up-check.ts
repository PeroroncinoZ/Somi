/**
 * Settings → "Check tab" for Sera heads-ups (D-052). Lists the task sheet's
 * tabs first, so a near-miss name ("Heads-up", "heads ups", "Heads-Ups")
 * still finds the tab, and a real miss names the tabs that do exist.
 */
import { headsUpHeaderProblems } from '../shared/heads-up';
import { a1, SheetsGetValue, SheetsMetaValue, type GoogleOp, type GoogleOpResult } from '../shared/muse';

export interface HeadsUpTabCheck {
  /** The tab's exact name in the sheet (may differ from what was typed). */
  tabName: string;
  headerOk: boolean;
  problems: string[];
}

/** Same tab, ignoring case, spaces, hyphens/underscores and a trailing "s". */
export function sameTabName(a: string, b: string): boolean {
  const norm = (t: string) => t.trim().toLowerCase().replace(/[\s_-]+/g, '').replace(/s$/, '');
  return norm(a) === norm(b);
}

export async function checkHeadsUpTab(google: { execute(op: GoogleOp): Promise<GoogleOpResult> }, spreadsheetId: string, typed: string): Promise<HeadsUpTabCheck> {
  const meta = await google.execute({ op: 'sheets.meta', spreadsheetId });
  if (!meta.ok) throw new Error(`Couldn't open the task sheet (${meta.code}): ${meta.message}`);
  const parsed = SheetsMetaValue.safeParse(meta.value);
  if (!parsed.success) throw new Error('Google returned an unexpected answer for the sheet.');
  const tabs = parsed.data.sheets.map((s) => s.title);
  const tabName = tabs.find((t) => t === typed) ?? tabs.find((t) => sameTabName(t, typed));
  if (!tabName) {
    throw new Error(`No tab named "${typed}" in "${parsed.data.title}". Its tabs are: ${tabs.map((t) => `"${t}"`).join(', ')}. Is this the sheet set under Muse bridge?`);
  }
  const res = await google.execute({ op: 'sheets.get', spreadsheetId, range: a1(tabName, 'A1:D1') });
  if (!res.ok) throw new Error(`Found the tab "${tabName}" but couldn't read it (${res.code}): ${res.message}`);
  const header = SheetsGetValue.safeParse(res.value);
  const problems = headsUpHeaderProblems(header.success ? header.data.values[0] : undefined);
  return { tabName, headerOk: problems.length === 0, problems };
}
