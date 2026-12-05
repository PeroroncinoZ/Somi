/**
 * Focus guard browser scripts (M9, D-074). One fixed AppleScript per browser
 * and job, written out here. Nothing is ever spliced into a script: the only
 * runtime value (the URL a Close tab must still match) arrives as argv.
 *
 * Checked on the development Mac: Google Chrome and Brave ship the Chromium
 * scripting dictionary (window: bounds, mode "normal"/"incognito", active tab;
 * tab: URL; close). Edge and Vivaldi are Chromium too; Arc documents
 * "URL of active tab of front window". Those three weren't installed, so
 * every optional part (mode, bounds) sits in a try block.
 */

export interface BrowserScripts {
  /** → "url\nmode\nx1,y1,x2,y2" (mode and bounds may be empty). "" when the browser has no window. */
  read: readonly string[];
  /** argv[1] = the URL just read; closes the active tab only if it still has exactly that URL → "closed" | "changed". */
  close: readonly string[];
}

/** The Chromium family's read script (Chrome, Brave, Edge, Vivaldi). */
function chromiumRead(appId: 'com.google.Chrome' | 'com.brave.Browser' | 'com.microsoft.edgemac' | 'com.vivaldi.Vivaldi'): readonly string[] {
  return Object.freeze([
    'on run argv',
    `if application id "${appId}" is not running then return ""`,
    `tell application id "${appId}"`,
    'if (count of windows) is 0 then return ""',
    'set w to front window',
    'set u to (URL of active tab of w) as text',
    'set m to "normal"',
    'try',
    'set m to (mode of w) as text',
    'end try',
    'set b to ""',
    'try',
    'set r to bounds of w',
    'set b to ((item 1 of r) as text) & "," & ((item 2 of r) as text) & "," & ((item 3 of r) as text) & "," & ((item 4 of r) as text)',
    'end try',
    'return u & linefeed & m & linefeed & b',
    'end tell',
    'end run',
  ]);
}

function closeIfSame(appId: string): readonly string[] {
  return Object.freeze([
    'on run argv',
    `if application id "${appId}" is not running then return "changed"`,
    `tell application id "${appId}"`,
    'if (count of windows) is 0 then return "changed"',
    'set t to active tab of front window',
    'considering case',
    'if ((URL of t) as text) is (item 1 of argv) then',
    'close t',
    'return "closed"',
    'end if',
    'end considering',
    'return "changed"',
    'end tell',
    'end run',
  ]);
}

const ARC_READ: readonly string[] = Object.freeze([
  'on run argv',
  'if application id "company.thebrowser.Browser" is not running then return ""',
  'tell application id "company.thebrowser.Browser"',
  'if (count of windows) is 0 then return ""',
  'set w to front window',
  'set u to (URL of active tab of w) as text',
  'set m to "normal"',
  'try',
  'if incognito of w then set m to "incognito"',
  'end try',
  'set b to ""',
  'try',
  'set r to bounds of w',
  'set b to ((item 1 of r) as text) & "," & ((item 2 of r) as text) & "," & ((item 3 of r) as text) & "," & ((item 4 of r) as text)',
  'end try',
  'return u & linefeed & m & linefeed & b',
  'end tell',
  'end run',
]);

/** Code-owned, frozen at load. Keyed by bundle ID (lsappinfo reports it). */
export const BROWSER_SCRIPTS: Readonly<Record<string, BrowserScripts>> = Object.freeze({
  'com.google.Chrome': { read: chromiumRead('com.google.Chrome'), close: closeIfSame('com.google.Chrome') },
  'com.brave.Browser': { read: chromiumRead('com.brave.Browser'), close: closeIfSame('com.brave.Browser') },
  'com.microsoft.edgemac': { read: chromiumRead('com.microsoft.edgemac'), close: closeIfSame('com.microsoft.edgemac') },
  'com.vivaldi.Vivaldi': { read: chromiumRead('com.vivaldi.Vivaldi'), close: closeIfSame('com.vivaldi.Vivaldi') },
  'company.thebrowser.Browser': { read: ARC_READ, close: closeIfSame('company.thebrowser.Browser') },
});

export interface TabRead {
  url: string;
  private: boolean;
  /** Screen rectangle of the front window in points (AppleScript's origin is the top-left of the main display, like Electron's). */
  bounds: { x: number; y: number; width: number; height: number } | null;
}

/** Parses the read script's output. Null when there's no window or no readable URL. */
export function parseTabRead(stdout: string): TabRead | null {
  const [url = '', mode = '', rect = ''] = stdout.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  if (!/^https?:\/\//i.test(url.trim())) return null;
  const nums = rect.split(',').map((n) => Number(n.trim()));
  const bounds =
    nums.length === 4 && nums.every((n) => Number.isFinite(n)) && nums[2]! > nums[0]! && nums[3]! > nums[1]!
      ? { x: Math.round(nums[0]!), y: Math.round(nums[1]!), width: Math.round(nums[2]! - nums[0]!), height: Math.round(nums[3]! - nums[1]!) }
      : null;
  const m = mode.trim().toLowerCase();
  return { url: url.trim(), private: m !== '' && m !== 'normal', bounds };
}

/** osascript arguments: each script line as its own -e, then argv. */
export function osascriptArgs(script: readonly string[], argv: readonly string[] = []): string[] {
  return [...script.flatMap((line) => ['-e', line]), ...argv];
}

/** Automation denied: macOS error -1743 ("Not authorized to send Apple events"). */
export const isAutomationDenied = (stderr: string): boolean => /-1743|not authori[sz]ed|not allowed/i.test(stderr);
