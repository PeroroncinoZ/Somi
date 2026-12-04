import { normalizeUrl, type AppRef, type ResolveRequest, type ResolveResult } from '../shared/desktop';
import { planCourseCalendarDemo } from './course-calendar';
import { DEMO_COURSE_ID } from '../adapters/fixtures/demo-exam';
import type { WorkerId } from './workers';

export interface PlannedStep {
  capability: string;
  title: string;
  owner: WorkerId;
  connectionId: string;
  input: Record<string, unknown>;
  /** Delay before this step becomes due, so demo progress is visible. */
  delayMs: number;
}

export type Plan =
  | { kind: 'reply'; reply: string }
  | {
      kind: 'task';
      taskKind: string;
      title: string;
      reply: string;
      steps: PlannedStep[];
      /** Tool scopes granted by the request itself. Muse tasks grant nothing until approval. */
      grantScopes: string[];
      connectionMode?: 'demo' | 'live';
      /** Resource scope recorded on grants for this task. */
      resourceScope?: string;
      /** Why the request's grant exists: 'user_request' (default) or 'policy:<tier>' (M2 approval policy). */
      grantSource?: string;
      /** Routing notes for the task's activity log (D-069: where the table disagreed with the model). */
      notes?: string[];
    };

/** Demo pacing; deterministic and overridable in tests. */
export interface DemoPacing {
  stepDelayMs: number;
  replyDelayMs: number;
}
export const DEFAULT_PACING: DemoPacing = { stepDelayMs: 1500, replyDelayMs: 8000 };

const HELP =
  'Demo mode — no external actions. I can:\n' +
  '• "Show a demo exam task" — a simulated Ed-question-to-calendar workflow using fixtures.\n' +
  '• "Open <website>" — open an http(s) URL in your default browser.\n' +
  '• "Open <app>" — open any app installed on this Mac.\n' +
  '• "Open a private window [with <website>] [in <browser>]", or "Open <website> in <browser>".\n' +
  '• "Play <Spotify link>" — in the Spotify app. With Spotify connected in live mode: "Play <playlist name>".\n' +
  'In live mode with Muse configured: "Test Muse connection" or "Ask Muse to <instruction>".\n' +
  'In live mode with the task sheet configured: "Test Instinct connection" or "Ask Sera to <instruction>" (you send Instinct the wake message yourself).\n' +
  'Live planning with a language model is not connected yet (milestone M2).';

/**
 * Deterministic planner used in demo mode. It matches a small set of
 * intents and never calls a model or the network. Its output is data that
 * the runtime validates; it cannot grant permissions beyond the task scope
 * it declares, and the runtime decides whether those scopes are granted.
 */
/** What planning needs from main's installed-app scan (D-060). */
export interface DesktopPlanning {
  resolve(req: ResolveRequest): Promise<ResolveResult>;
  /** Settings → Desktop browser override; null → the system default. */
  preferredBrowser: string | null;
}

/** Open one installed app (local action; main re-checks the bundle against its scan). */
export function planOpenApp(app: AppRef): Extract<Plan, { kind: 'task' }> {
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Open ${app.name}`,
    reply: `Opening ${app.name}.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.open_app', title: `Open ${app.name}`, owner: 'desktop', connectionId: 'local', input: { app }, delayMs: 0 }],
  };
}

/** Open a normalized http(s) URL in the default browser (local action). */
export function planOpenUrl(url: string): Extract<Plan, { kind: 'task' }> {
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Open ${new URL(url).hostname}`,
    reply: `Opening ${url}.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.open_url', title: `Open ${url}`, owner: 'desktop', connectionId: 'local', input: { url }, delayMs: 0 }],
  };
}

const choiceList = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);

function resolutionReply(res: Exclude<ResolveResult, { kind: 'one' }>): Plan {
  if (res.kind === 'many') return { kind: 'reply', reply: `Which one did you mean: ${choiceList(res.choices)}?` };
  return { kind: 'reply', reply: res.kind === 'none' ? res.reason : "That's a Spotify item, not an app." };
}

/** Play a Spotify playlist (or a pasted link) in the Spotify app (D-065). */
export function planPlaySpotify(media: Extract<ResolveResult, { kind: 'media' }>): Extract<Plan, { kind: 'task' }> {
  const label = media.source === 'link' ? 'a Spotify link' : `“${media.name}”`;
  const by = media.source === 'search' && media.owner ? ` by ${media.owner}` : '';
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Play ${label} on Spotify`,
    reply: `Putting on ${label}${by}.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.play_spotify', title: `Play ${label} on Spotify`, owner: 'desktop', connectionId: 'local', input: { uri: media.uri, name: media.source === 'link' ? 'that Spotify link' : media.name }, delayMs: 0 }],
  };
}

/** A playlist name or link: your playlist, the top public match, a question when several of yours match, or why not. */
export async function planPlayNamed(query: string, desktop: DesktopPlanning | undefined): Promise<Plan> {
  if (!desktop) return { kind: 'reply', reply: "I can't reach Spotify right now." };
  const q = query.trim();
  if (!q) return { kind: 'reply', reply: 'Which playlist should I play?' };
  const res = await desktop.resolve({ role: 'spotify', name: q.slice(0, 300) });
  if (res.kind === 'media') return planPlaySpotify(res);
  if (res.kind === 'many') return { kind: 'reply', reply: `Which playlist: ${choiceList(res.choices)}?` };
  return { kind: 'reply', reply: res.kind === 'none' ? res.reason : "I couldn't find that on Spotify." };
}

/** An app by name: one installed app, a question when several match, or why not. */
export async function planOpenAppNamed(name: string, desktop: DesktopPlanning | undefined): Promise<Plan> {
  if (!desktop) return { kind: 'reply', reply: "I can't check which apps are installed right now." };
  const res = await desktop.resolve({ role: 'app', name });
  return res.kind === 'one' ? planOpenApp(res.app) : resolutionReply(res);
}

/**
 * A private window, or a normal window in a named browser. An empty browser
 * name means Settings' browser, else the system default. For private windows
 * the URL appears in no title, reply or detail, so the activity log, board and
 * journal never hold it (D-060); the chat keeps only what the user typed.
 */
export async function planBrowserWindow(kind: 'open_private' | 'open_url_in', rawUrl: string, browserName: string, desktop: DesktopPlanning | undefined): Promise<Plan> {
  if (!desktop) return { kind: 'reply', reply: "I can't check which browsers are installed right now." };
  let url: string | null = null;
  if (rawUrl.trim()) {
    url = normalizeUrl(rawUrl);
    if (!url) return { kind: 'reply', reply: `"${rawUrl.slice(0, 80)}" isn't a web address I can open (http or https only, no passwords in it).` };
  }
  const res = await desktop.resolve({ role: 'browser', name: browserName.trim() || desktop.preferredBrowser || '' });
  if (res.kind !== 'one') return resolutionReply(res);
  const browser = res.app;
  if (kind === 'open_private') {
    if (!res.privateWindows) {
      const target = url ? `${new URL(url).hostname} in ${browser.name}` : browser.name;
      return { kind: 'reply', reply: `I can't open a private window in ${browser.name}; it doesn't support that from Somi. Want a normal window instead? Say "open ${target}".` };
    }
    const title = `Open a private window in ${browser.name}`;
    return {
      kind: 'task',
      taskKind: 'desktop',
      title,
      reply: `Opening a private window in ${browser.name}. Somi keeps no record of the address.`,
      grantScopes: [],
      steps: [{ capability: 'desktop.open_private', title, owner: 'desktop', connectionId: 'local', input: { browser, url }, delayMs: 0 }],
    };
  }
  const where = url ? `${new URL(url).hostname} in ${browser.name}` : browser.name;
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Open ${where}`,
    reply: `Opening ${url ? `${url} in ${browser.name}` : browser.name}.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.open_url_in', title: url ? `Open ${url} in ${browser.name}` : `Open ${browser.name}`, owner: 'desktop', connectionId: 'local', input: { browser, url }, delayMs: 0 }],
  };
}

const PRIVATE_WINDOW = /^(?:please\s+)?(?:open\s+|start\s+)?(?:(?:an?|new)\s+)*(?:private|incognito|inprivate)\s+(?:browser\s+)?(?:window|tab)(?:\s+(?:with|to|for|on|at)\s+(\S+?))?(?:\s+in\s+(.+?))?[.!]?$/i;
const OPEN_PRIVATELY = /^(?:please\s+)?(?:open|launch)\s+(\S+)\s+(?:privately|in\s+(?:an?\s+)?(?:private|incognito|inprivate)(?:\s+(?:window|mode|tab))?)(?:\s+in\s+(.+?))?[.!]?$/i;
const OPEN_IN = /^(?:please\s+)?(?:open|launch)\s+(\S+)\s+in\s+(.+?)[.!]?$/i;
/** "play my study mix", "open spotify and play lofi beats", "put on <link> on spotify" (D-065). */
const PLAY = /^(?:please\s+|can you\s+|could you\s+)?(?:(?:open|launch)\s+spotify\s+(?:and|then)\s+)?(?:play|put on)\s+(.+?)(?:\s+(?:on|in)\s+spotify)?(?:\s+please)?[.!?]?$/i;

export async function planDemoRequest(text: string, now: Date, pacing: DemoPacing = DEFAULT_PACING, desktop?: DesktopPlanning): Promise<Plan> {
  const t = text.trim();

  if (/\bdemo\b.*\bexam\b|\bexam\b.*\bdemo\b/i.test(t)) {
    const d = pacing.stepDelayMs;
    const replyAvailableAt = new Date(now.getTime() + d + pacing.replyDelayMs).toISOString();
    return {
      kind: 'task',
      taskKind: 'demo_exam',
      title: 'Demo: DEMO 101 midterm → calendar',
      reply:
        'Starting a demo exam task. It uses fixture course data and a simulated calendar — ' +
        'nothing is posted and no real calendar is changed. Watch progress in Tasks.',
      grantScopes: ['calendar.create_event'],
      steps: [
        { capability: 'academic.search_sources', title: 'Check course sources for an existing answer', owner: 'academic', connectionId: 'demo-academic', input: { courseId: DEMO_COURSE_ID }, delayMs: 0 },
        { capability: 'academic.await_reply', title: 'Wait for an instructor reply (simulated)', owner: 'academic', connectionId: 'demo-academic', input: { threadRef: 'fixture-thread-1', replyAvailableAt }, delayMs: d },
        { capability: 'academic.extract_exam_details', title: 'Extract exam details from the authoritative reply', owner: 'academic', connectionId: 'demo-academic', input: {}, delayMs: d },
        { capability: 'calendar.preview_event', title: 'Prepare calendar event preview', owner: 'calendar', connectionId: 'local', input: { calendarRef: 'demo-calendar' }, delayMs: d },
        { capability: 'calendar.create_event', title: 'Create event on the simulated calendar', owner: 'calendar', connectionId: 'demo-calendar', input: { calendarRef: 'demo-calendar' }, delayMs: d },
      ],
    };
  }

  // Course date → calendar (D-046): in demo mode only the fixture course exists.
  if (/\bcalendar\b/i.test(t) && /\b(midterm|final|exam|quiz|due)\b/i.test(t)) {
    if (/\bdemo\s*101\b/i.test(t)) {
      const item = /\b(midterm|final|quiz|exam)\b/i.exec(t)?.[1]?.toLowerCase() ?? 'midterm';
      return planCourseCalendarDemo({ course: 'DEMO 101', item, calendar: null }, now, pacing);
    }
    return { kind: 'reply', reply: 'In demo mode I only know the fixture course. Try "When is my DEMO 101 midterm? Put it on my calendar."' };
  }

  const play = PLAY.exec(t);
  if (play?.[1]) return planPlayNamed(play[1], desktop);

  const priv = PRIVATE_WINDOW.exec(t) ?? OPEN_PRIVATELY.exec(t);
  if (priv) return planBrowserWindow('open_private', priv[1] ?? '', priv[2] ?? '', desktop);
  const openIn = OPEN_IN.exec(t);
  if (openIn?.[1] && normalizeUrl(openIn[1])) return planBrowserWindow('open_url_in', openIn[1], openIn[2]!, desktop);

  const open = /^(?:please\s+)?(?:open|launch)\s+(.+?)[.!]?$/i.exec(t);
  if (open?.[1]) {
    const target = open[1].trim();
    const app = await planOpenAppNamed(target, desktop);
    if (app.kind === 'task') return app;
    const url = normalizeUrl(target);
    if (url && !/\s/.test(target)) return planOpenUrl(url);
    return app;
  }

  if (/^(help|\?|what can you do)/i.test(t)) return { kind: 'reply', reply: HELP };

  return {
    kind: 'reply',
    reply: `I'm in demo mode without a language model, so I only understand a few requests.\n\n${HELP}`,
  };
}
