/** M2: one row per model call (tokens from response.usage). No prompt or reply text is stored here. */
export const migration0003 = {
  version: 3,
  name: 'model_usage',
  sql: `
CREATE TABLE model_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT,
  purpose TEXT NOT NULL CHECK (purpose IN ('plan', 'phrase')),
  outcome TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX model_usage_created ON model_usage (created_at);
CREATE INDEX model_usage_task ON model_usage (task_id);
`,
};
