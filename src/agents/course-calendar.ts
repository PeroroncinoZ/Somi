/**
 * Course date → calendar (D-046): one task whose steps code owns.
 *   A  Sera (Instinct) looks the date up, read-only, answering one fixed line.
 *      Somi validates it, checks for an event it already added, decides the tier.
 *   B  Seori (Muse) adds (or updates) exactly the validated event.
 * Not a generic chaining framework: this one workflow, written out.
 */
import { DEMO_COURSE_ID } from '../adapters/fixtures/demo-exam';
import { seraLookupInstruction } from '../shared/course-date';
import type { InstinctSettings } from '../shared/messages';
import type { MuseSettings } from '../shared/muse';
import { DEFAULT_PACING, type DemoPacing, type Plan, type PlannedStep } from './demo-planner';
import { planInstinctTask } from './muse-planner';

export interface CourseDateRequest {
  course: string;
  item: string;
  /** A calendar the user named in the request (else the saved one). */
  calendar: string | null;
}

export const COURSE_CALENDAR_KIND = 'course_calendar';

const flow = (capability: string, title: string, input: Record<string, unknown>): PlannedStep => ({
  capability,
  title,
  owner: 'somi',
  connectionId: 'local',
  input,
  delayMs: 0,
});

/** Steps after the lookup, shared by both modes up to the write. */
function checks(req: CourseDateRequest): PlannedStep[] {
  const base = { course: req.course, item: req.item };
  return [
    flow('calendar_flow.validate', "Check Sera's answer", base),
    flow('calendar_flow.check_duplicate', 'Look for an event Somi already added', base),
    flow('calendar_flow.approve', 'Decide whether to ask before adding it', { ...base, calendar: req.calendar }),
  ];
}

export function planCourseCalendarLive(
  req: CourseDateRequest,
  settings: MuseSettings & { spreadsheetId: string; sheetName: string },
  doorbell: InstinctSettings,
  now: Date,
  randomBytes: (n: number) => Buffer,
): Extract<Plan, { kind: 'task' }> {
  const lookup = planInstinctTask({ kind: 'general', instruction: seraLookupInstruction(req.course, req.item) }, settings, now, randomBytes, doorbell, { readOnly: true });
  if (lookup.kind !== 'task') throw new Error('lookup plan failed');
  const firstCheckMs = Math.min(settings.pollIntervalSec, 30) * 1000;
  // Seori's steps get their scope and grant resource from the approval step's output (built from validated fields only).
  const fromApproval = { scopeFrom: 'calendar_flow.approve' };
  return {
    ...lookup,
    taskKind: COURSE_CALENDAR_KIND,
    title: `Calendar: ${req.course} ${req.item}`,
    reply: lookup.reply,
    steps: [
      ...lookup.steps.map((s, i) => (i === 0 ? { ...s, title: 'Start Sera’s lookup' } : s)),
      ...checks(req),
      { capability: 'muse.create_row', title: 'Add Seori’s calendar row to the task sheet', owner: 'muse', connectionId: 'muse-bridge', input: fromApproval, delayMs: 0 },
      { capability: 'muse.send_email', title: 'Email Seori (Muse)', owner: 'muse', connectionId: 'muse-bridge', input: fromApproval, delayMs: 0 },
      { capability: 'muse.await_result', title: 'Check the row for Seori’s event link', owner: 'muse', connectionId: 'muse-bridge', input: fromApproval, delayMs: firstCheckMs },
      flow('calendar_flow.verify_event', 'Verify the event link and record it', { course: req.course, item: req.item }),
    ],
  };
}

/** Demo: the same checks and approval on fixture data, with the simulated calendar. No network. */
export function planCourseCalendarDemo(req: CourseDateRequest, now: Date, pacing: DemoPacing = DEFAULT_PACING): Extract<Plan, { kind: 'task' }> {
  const d = pacing.stepDelayMs;
  const replyAvailableAt = new Date(now.getTime() + d + pacing.replyDelayMs).toISOString();
  return {
    kind: 'task',
    taskKind: COURSE_CALENDAR_KIND,
    title: `Calendar: ${req.course} ${req.item} (demo)`,
    reply: `Looking up ${req.course} ${req.item} in the demo fixtures, then adding it to the simulated calendar. Nothing real is read or changed.`,
    grantScopes: [],
    connectionMode: 'demo',
    steps: [
      { capability: 'academic.search_sources', title: 'Check course sources (fixture)', owner: 'academic', connectionId: 'demo-academic', input: { courseId: DEMO_COURSE_ID }, delayMs: 0 },
      { capability: 'academic.await_reply', title: 'Wait for an instructor reply (simulated)', owner: 'academic', connectionId: 'demo-academic', input: { threadRef: 'fixture-thread-1', replyAvailableAt }, delayMs: d },
      { capability: 'academic.extract_exam_details', title: 'Extract the date (fixture)', owner: 'academic', connectionId: 'demo-academic', input: {}, delayMs: d },
      ...checks(req),
      { capability: 'calendar.create_event', title: 'Add it to the simulated calendar', owner: 'calendar', connectionId: 'demo-calendar', input: { calendarRef: 'demo-calendar' }, delayMs: d },
      flow('calendar_flow.verify_event', 'Record the event', { course: req.course, item: req.item }),
    ],
  };
}
