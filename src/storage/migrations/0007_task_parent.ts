/** Routines (M8 Part 4, D-070): a routine run is a parent task with one child task per construct or desktop step. */
export const migration0007 = {
  version: 7,
  name: "task_parent",
  sql: `
ALTER TABLE tasks ADD COLUMN parent_task_id TEXT REFERENCES tasks(id);
CREATE INDEX idx_tasks_parent ON tasks(parent_task_id);
`,
};
