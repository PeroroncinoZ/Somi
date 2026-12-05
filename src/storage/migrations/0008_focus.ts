/**
 * Focus guard (M9, D-074). Rules, the focus session and settings; usage as
 * seconds per rule site per local day (no URLs, titles or visit times); and
 * "5 more minutes" / "for school" unlocks by day (no time of day), whose
 * reasons feed the weekly summary. Kept 30 days.
 */
export const migration0008 = {
  version: 8,
  name: 'focus',
  sql: `
CREATE TABLE focus_rules (
  id TEXT PRIMARY KEY,
  rule_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE focus_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);
CREATE TABLE focus_usage (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, site)
);
CREATE TABLE focus_unlocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('snooze', 'school')),
  reason TEXT
);
CREATE INDEX idx_focus_unlocks_day ON focus_unlocks(day, site);
`,
};
