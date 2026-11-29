/**
 * Logical specialist roles (SOMI_DESIGN.md §7). These are not separate
 * models; in M2 they may share one model with scoped context. Simple
 * deterministic operations never need a model call.
 */
export const WORKERS = {
  academic: { label: 'Academic worker', capabilities: ['academic.search_sources', 'academic.await_reply', 'academic.extract_exam_details'] },
  calendar: { label: 'Calendar worker', capabilities: ['calendar.preview_event', 'calendar.create_event'] },
  desktop: { label: 'Desktop tools', capabilities: ['desktop.open_url', 'desktop.open_app'] },
} as const;
export type WorkerId = keyof typeof WORKERS;
