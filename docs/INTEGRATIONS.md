# Project Somi — Integration Access Record

No credentials or private course content are recorded here. Status values: verified-live / demo-only / manual / blocked / unsupported.

As of 2026-12-02, Somi has made live Google Sheets and Gmail-send requests: the Instinct tasks and the Muse connection test, all recorded below. Somi has sent no iMessage yet.

## Instinct
Product / account type: Instinct (https://app.instinct.com/workspace), the user's existing account. Shown in Somi as "Sera".
Required capability: Somi dispatches a task, observes its status, retrieves a result.

User-verified facts (2026-12-01, outside Somi):
- The user reaches Instinct by iMessage.
- Instinct signs in to Ed, Canvas, and Gradescope as the user (UW NetID + Duo). The user approves Duo pushes or texts Instinct the passcode. Done for real: Gradescope due-date checks, Ed discussion posts.
- Instinct can operate Muse's website, signed in to the user's account.
- **Hand test passed:** messaged by iMessage, Instinct opened the Somi Task Queue sheet and completed a `SOMI-ACK` row.
- Instinct has no inbox of its own; it says it uses the user's Gmail.

**Route A: inbound API.** None found. Unused. No endpoints are assumed.
**Route B: email intake.** Unverified and unused. Emailing Instinct would mean emailing the user.
**Route C: sheet + manual doorbell (implemented, SOMI_DESIGN.md §4b).**
- Submit: append a row (`assigned_to = instinct`, rules in the instruction column) with `valueInputOption=RAW`. Then the user sends the wake message (`Somi task <id>. Row: <link> — follow the instruction in that row.`) to Instinct themselves and chooses "I sent it" in Somi. Somi sends no iMessage or email.
- Status/result: read that row (same protocol and validation as Muse; `assigned_to` must stay `instinct`).
Authentication mechanism: Somi needs only its Google connection (Sheets) for the row. Instinct holds the user's own logins; Somi never stores, requests, or relays the NetID password or Duo codes.
Cancellation and reconciliation behavior: no cancellation interface; cancelling in Somi only stops watching. Row writes reconcile by task ID. The wake message is never resent by Somi.
Permission and rate-limit constraints: same Google scopes and polling as Muse. Duo can stall a task; Instinct is asked to report that as `needs_input` "waiting for Duo".
Test performed and observed result:
- Automated: fixture tests only (`tests/integration/instinct-bridge.test.ts`, fake Google, no network).
- Live through Somi: **passed 2026-12-01** (user ran docs/INSTINCT_BRIDGE_SETUP.md on build `0fa39ac`; agent read the local task record, which holds no credentials). Task `SOMI-20261202-CYFQ4KH1` (`instinct_connection_test`): approved 00:40:20Z → row 5 appended and read back 00:40:22Z (one `muse.create_row` effect, confirmed, no reconciliation) → user chose "I sent it" 00:41:59Z after messaging Instinct by iMessage → Instinct set status completed with result `SOMI-ACK-B03C8905` (the expected one-time code) and completed_at 2026-12-01T16:42:44-08:00 → Somi observed it on the second check at 00:43:30Z. No email or other message was sent by Somi.
- Second connection test through Somi, **passed 2026-12-02**: task `SOMI-20261202-X7N03DWJ`, manual doorbell, row 8 written once, "I sent it" 01:48:02Z, Instinct wrote the expected `SOMI-ACK-D83D5F4A`, and Somi verified it at 01:49:26Z. It could not check D-025 (fresh check time), because a connection test's result is the code alone. A read-only real task is still needed for that.
Status: **verified-live (manual doorbell)**. What this proves: Somi → sheet row → user-sent wake message → Instinct → sheet → Somi works end to end for a harmless task. It does not prove Instinct's behavior on real course-site tasks, Duo handling through the row, or any automatic doorbell.
- First real task through Somi, **completed 2026-12-01** (read-only): "Ask Sera to list my Gradescope due dates this week." Task `SOMI-20261202-Q625YB2Z`: row 6 written once; the user chose "I sent it" at 16:55:02 PST; Instinct completed at 16:55:12 with a plausible per-course list; Somi observed it at 16:55:32. **Freshness caveat:** the result said "Verified live on Gradescope … 4:19 PM", before the task existed (16:51), so Instinct probably reused an earlier check. Response: D-025 adds a fresh-check rule to the row. Duo did not come up (Instinct's session was already signed in), so the Duo-through-the-row path is still unexercised.
**Doorbell D: iMessage from this Mac (implemented 2026-12-02, live test pending).**
- Interface: the Messages app's AppleScript `send` command, run by main as `/usr/bin/osascript` via `execFile` with a fixed script and argv only. Somi never reads the Messages database.
- Verified locally (read-only, 2026-12-02, macOS 26.6): Messages' scripting dictionary (`sdef /System/Applications/Messages.app`) has `send` (to a `participant` or `chat`), the `participant` class (no `buddy`), and `account` with `service type` (SMS/iMessage/RCS), `enabled`, and `connection status` (includes `connected`). The fixed send script compiles against it (`osacompile`, no execution).
- Not yet verified: that `participant <handle> of <iMessage account>` resolves Instinct's handle, the Automation prompt's wording and the app it names (in development, likely Electron or osascript), and an actual send. Messages accepting a send does not confirm delivery.
- Test performed: automated only (`tests/unit/messages-executor.test.ts`, `tests/integration/instinct-imessage.test.ts`; no real Messages). Live: pending; procedure in docs/INSTINCT_BRIDGE_SETUP.md → "Automatic doorbell".

Remaining blocker and next useful action: the user runs the automatic-doorbell live test. Real Instinct tasks ("Ask Sera to …") are usable with approval; keep them read-only until a posting flow with exact-text preview exists. Results are untrusted and may be stale; spot-check time-sensitive answers. Automatic doorbell (iMessage from the Mac via Messages scripting) remains unbuilt and needs separate authorization.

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
- Live: **passed 2026-12-02** (user ran docs/MUSE_BRIDGE_SETUP.md; the agent read the local task record, which holds no credentials). Task `SOMI-20261202-T45Y5RR0` (`muse_connection_test`): approved 01:44:15Z → row 7 appended and read back 01:44:16Z (one `muse.create_row` effect, confirmed, no reconciliation) → one email sent 01:44:17Z (one `muse.send_email` effect, confirmed, Gmail message ID recorded) → Muse set completed with result `SOMI-ACK-048458A5` (the expected one-time code), completed_at 2026-12-02T01:45:26Z → Somi verified it on the second check, 01:45:49Z. Two earlier connection tests (2026-12-02 00:50Z) were cancelled at the approval card and wrote or sent nothing.
Status: **verified-live (Route B)**. What this proves: email from the user's verified address → Muse → sheet → Somi works for a harmless task. It does not prove Muse's behavior on real tasks or calendar actions.
Remaining blocker and next useful action: none for the bridge itself. Calendar actions through Muse are deliberately deferred to a later, separately authorized test.

### Google (for the Muse bridge)
Official documentation (verified 2026-11-28):
- Installed-app OAuth (loopback 127.0.0.1, PKCE S256, state; custom schemes and copy/paste flow no longer supported): https://developers.google.com/identity/protocols/oauth2/native-app
- Sheets `values.append` and `UpdateValuesResponse.updatedRange`: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append
- Gmail `users.messages.send` (gmail.send scope suffices; raw base64url RFC 2822): https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
- 7-day refresh-token expiry for apps in Testing: https://developers.google.com/identity/protocols/oauth2/production-readiness/overview

Live observations (2026-12-01, the user's own Desktop OAuth client in Testing status):
- The first sign-in failed with "Error 403: access_denied" until the user added their own account under Google Auth Platform → Audience → Test users. After that, the loopback + PKCE flow connected.
- Sheets `status`, `sheets.meta`, `sheets.get`, and `sheets.append` all worked live in the two Instinct tasks.
- `gmail.send` worked live in the Muse connection test (2026-12-02).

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
