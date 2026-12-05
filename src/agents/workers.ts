/**
 * Logical specialist roles (SOMI_DESIGN.md §7). These are not separate
 * models; in M2 they may share one model with scoped context. Simple
 * deterministic operations never need a model call.
 */
export const WORKERS = {
  academic: { label: 'Academic worker', capabilities: ['academic.search_sources', 'academic.await_reply', 'academic.extract_exam_details'] },
  calendar: { label: 'Calendar worker', capabilities: ['calendar.preview_event', 'calendar.create_event'] },
  desktop: { label: 'Desktop tools', capabilities: ['desktop.open_url', 'desktop.open_app', 'desktop.open_private', 'desktop.open_url_in', 'desktop.play_spotify', 'desktop.focus_rule'] },
  muse: {
    label: 'Muse (external, via email + sheet)',
    capabilities: ['muse.approve_dispatch', 'muse.create_row', 'muse.send_email', 'muse.await_result'],
  },
  instinct: {
    label: 'Instinct (external, via your message + sheet)',
    capabilities: ['muse.approve_dispatch', 'muse.create_row', 'bridge.manual_wake', 'bridge.send_imessage', 'muse.await_result'],
  },
  /** Code-owned checks between agent steps (course date → calendar, D-046). No model, no network. */
  somi: {
    label: 'Somi (checks and approvals)',
    capabilities: ['calendar_flow.validate', 'calendar_flow.check_duplicate', 'calendar_flow.approve', 'calendar_flow.verify_event', 'routine.fan_in'],
  },
} as const;
export type WorkerId = keyof typeof WORKERS;
