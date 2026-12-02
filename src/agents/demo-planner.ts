import { KNOWN_APPS, normalizeUrl, resolveAppId, type AppId } from '../shared/desktop';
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
  `• "Open <app>" — open an allowlisted app (${Object.values(KNOWN_APPS).map((a) => a.label).join(', ')}).\n` +
  'In live mode with Muse configured: "Test Muse connection" or "Ask Muse to <instruction>".\n' +
  'In live mode with the task sheet configured: "Test Instinct connection" or "Ask Sera to <instruction>" (you send Instinct the wake message yourself).\n' +
  'Live planning with a language model is not connected yet (milestone M2).';

/**
 * Deterministic planner used in demo mode. It matches a small set of
 * intents and never calls a model or the network. Its output is data that
 * the runtime validates; it cannot grant permissions beyond the task scope
 * it declares, and the runtime decides whether those scopes are granted.
 */
/** Open an allowlisted app (local action; main's executor re-checks the allowlist). */
export function planOpenApp(appId: AppId): Extract<Plan, { kind: 'task' }> {
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Open ${KNOWN_APPS[appId].label}`,
    reply: `Opening ${KNOWN_APPS[appId].label}. This is a local action on this Mac.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.open_app', title: `Open ${KNOWN_APPS[appId].label}`, owner: 'desktop', connectionId: 'local', input: { app: appId }, delayMs: 0 }],
  };
}

/** Open a normalized http(s) URL in the default browser (local action). */
export function planOpenUrl(url: string): Extract<Plan, { kind: 'task' }> {
  return {
    kind: 'task',
    taskKind: 'desktop',
    title: `Open ${new URL(url).hostname}`,
    reply: `Opening ${url} in your default browser. This is a local action; Somi itself makes no request.`,
    grantScopes: [],
    steps: [{ capability: 'desktop.open_url', title: `Open ${url}`, owner: 'desktop', connectionId: 'local', input: { url }, delayMs: 0 }],
  };
}

export function planDemoRequest(text: string, now: Date, pacing: DemoPacing = DEFAULT_PACING): Plan {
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

  const open = /^(?:please\s+)?(?:open|launch)\s+(.+?)[.!]?$/i.exec(t);
  if (open?.[1]) {
    const target = open[1].trim();
    const appId = resolveAppId(target);
    if (appId) return planOpenApp(appId);
    const url = normalizeUrl(target);
    if (url) return planOpenUrl(url);
    return {
      kind: 'reply',
      reply: `I can't open "${target}". I can open http(s) websites or these apps: ${Object.values(KNOWN_APPS).map((a) => a.label).join(', ')}.`,
    };
  }

  if (/^(help|\?|what can you do)/i.test(t)) return { kind: 'reply', reply: HELP };

  return {
    kind: 'reply',
    reply: `I'm in demo mode without a language model, so I only understand a few requests.\n\n${HELP}`,
  };
}
