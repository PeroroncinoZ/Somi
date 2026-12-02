/** Adds user-input requests on tasks and consecutive-failure counting on steps. */
export const migration0002 = {
  version: 2,
  name: 'input_requests_and_failure_counts',
  sql: `
ALTER TABLE tasks ADD COLUMN input_request_json TEXT;
ALTER TABLE steps ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE effects ADD COLUMN output_json TEXT;
`,
};
