/** Course date → calendar: one row per (mode, course, item), so a second request finds the event already added (D-046). */
export const migration0004 = {
  version: 4,
  name: 'calendar_workflows',
  sql: `
CREATE TABLE calendar_workflows (
  mode TEXT NOT NULL CHECK (mode IN ('demo', 'live')),
  course_key TEXT NOT NULL,
  item_key TEXT NOT NULL,
  course TEXT NOT NULL,
  item TEXT NOT NULL,
  event_task_id TEXT NOT NULL,
  event_link TEXT,
  date TEXT NOT NULL,
  start TEXT,
  time_zone TEXT NOT NULL,
  calendar TEXT,
  last_task_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (mode, course_key, item_key)
);
`,
};
