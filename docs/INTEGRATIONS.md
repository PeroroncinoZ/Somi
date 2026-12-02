# Project Somi — Integration Access Record

No credentials or private course content are recorded here. Status values: verified-live / demo-only / manual / blocked / unsupported.

As of 2026-11-28, Somi itself has made no live external request. The Muse email/Sheets route was verified by the user outside Somi; Somi's own live test is pending.

## Instinct
Product / account type: Instinct workspace (https://app.instinct.com/workspace), user-supplied.
Required capability: Somi submits a job, polls its status, retrieves a structured result, and cancels it if supported.
Official documentation or authorized observation: none found or exercised yet.
Authentication mechanism: unknown.
Submit / status / result interface: unverified. No endpoints are assumed.
Cancellation and reconciliation behavior: unknown.
Permission and rate-limit constraints: unknown.
Test performed and observed result: none.
Status: unsupported (adapter disabled; shown as such in Settings → Connections).
Remaining blocker and next useful action: in M4, look for official developer or API documentation for an inbound task API. Do not automate the chat UI.

## Muse
Product / account type: Muse (https://muse.ai/), the user's existing account, with the user's personal email address verified with Muse.
Required capability: dispatch a task, observe its status, retrieve a structured result.

**Route A: direct API.** Unverified and unused. Connector documentation (https://platform.muse.ai/docs) describes outbound connectors, which does not show that Somi can call Muse. No Muse API key is requested.

**Route B: email + Google Sheet (implemented).**
Official documentation or authorized observation: user-reported test, 2026-11-28.
1. The user's verified address emailed Muse an instruction to perform a task recorded in a Google Sheet.
2. Muse read the task, updated its row, and replied by email.

Sheet: private "Somi Task Queue", columns `task_id | assigned_to | instruction | status | result | completed_at`.
Authentication mechanism: Muse trusts the sender address. Somi sends through the Gmail API as the user, via Google OAuth, and refuses to send unless the connected account equals the configured Muse-verified address.
Submit / status / result interface:
- Submit: append a row with `valueInputOption=RAW`, then send an email whose subject is `Somi task <task_id>`.
- Status/result: read that row.
- The reply protocol in the email asks Muse to set status to completed, failed, or needs_input, put its answer or question in result, and fill completed_at.
Cancellation and reconciliation behavior:
- There is no cancellation interface; cancelling in Somi only stops watching.
- A row write is reconciled by searching for the unique task ID.
- A sent email cannot be reconciled with send-only access. An uncertain send asks the user and never auto-resends.
Permission and rate-limit constraints:
- Google scopes: `openid email https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/gmail.send`.
- Polling defaults to 60 s, well within Sheets per-user read quotas. 429 responses back off and respect Retry-After.
- Apps left in Google "Testing" status get refresh tokens that expire after 7 days, so the user must reconnect weekly unless the app is published.
Test performed and observed result:
- Automated: fixture tests only (`tests/integration/muse-bridge.test.ts`, fake Google, no network).
- Live: **pending**. The first live check is the harmless connection test ("Test Muse connection"): Muse must write a one-time `SOMI-ACK-…` code to the row.
Status: implemented, live test pending. Mark it verified-live only after the connection test passes and is recorded here.
Remaining blocker and next useful action: the user creates a Desktop OAuth client, connects in Somi, configures the sheet, Muse address, and verified address, and runs the connection test (docs/MUSE_BRIDGE_SETUP.md). Calendar actions through Muse are deliberately deferred to a later, separately authorized test.

### Google (for the Muse bridge)
Official documentation (verified 2026-11-28):
- Installed-app OAuth (loopback 127.0.0.1, PKCE S256, state; custom schemes and copy/paste flow no longer supported): https://developers.google.com/identity/protocols/oauth2/native-app
- Sheets `values.append` and `UpdateValuesResponse.updatedRange`: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append
- Gmail `users.messages.send` (gmail.send scope suffices; raw base64url RFC 2822): https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
- 7-day refresh-token expiry for apps in Testing: https://developers.google.com/identity/protocols/oauth2/production-readiness/overview

## Ed Discussion
Product / account type: student account on Ed (course-specific).
Required capability: read course sources, post a question, observe replies with trusted author-role metadata.
Official documentation or authorized observation: none exercised.
Authentication mechanism: unknown. Guessed private APIs must not be used.
Submit / status / result interface: unverified.
Cancellation and reconciliation behavior: unknown.
Permission and rate-limit constraints: unknown.
Test performed and observed result: none. The demo uses fictional fixtures (`src/adapters/fixtures/demo-exam.ts`).
Status: unsupported (feasibility work is scheduled for M4).
Remaining blocker and next useful action: M4 feasibility study. Get an explicitly authorized test course or resource before any live post.

## Google Calendar
Product / account type: the user's Google account; a user-selected test calendar.
Required capability: create/get/update events with a stable client-supplied event ID.
Official documentation or authorized observation: https://developers.google.com/workspace/calendar/api/guides/create-events. Re-verify during M3.
Authentication mechanism: desktop OAuth with PKCE (planned for M3), with tokens in the macOS Keychain.
Status: unconfigured. The demo uses a simulated calendar (`src/adapters/demo-calendar.ts`). Somi's Google connection for the Muse bridge does not request Calendar access.
Remaining blocker and next useful action: M3.

## Language model provider
Status: unconfigured. Demo mode uses a deterministic planner (`src/agents/demo-planner.ts`) and makes no model requests. A provider adapter arrives in M2.
