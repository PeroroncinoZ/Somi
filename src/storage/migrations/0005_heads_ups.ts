/** Sera heads-ups (D-052): which rows were seen (by content hash), and the watcher's small state. */
export const migration0005 = {
  version: 5,
  name: 'heads_ups',
  sql: `
CREATE TABLE heads_ups (
  hash TEXT PRIMARY KEY,
  time_text TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  source TEXT,
  hidden_fields TEXT NOT NULL DEFAULT '[]',
  bubble INTEGER NOT NULL DEFAULT 0,
  demo INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL
);
CREATE INDEX heads_ups_seen ON heads_ups (first_seen_at);
CREATE TABLE watch_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
};
