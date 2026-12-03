/** Voice (M6): what Somi may say aloud for a message (its own words only; never agent results). */
export const migration0006 = {
  version: 6,
  name: 'message_speech',
  sql: `
ALTER TABLE messages ADD COLUMN speech TEXT;
`,
};
