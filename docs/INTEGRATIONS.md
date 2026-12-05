# Project Somi — Integration Access Record

No credentials or private course content are recorded here. Status values: verified-live / demo-only / manual / blocked / unsupported.

As of 2026-12-02, Somi has made live Google Sheets and Gmail-send requests (the Instinct tasks and the Muse connection test) and sent wake iMessages to Instinct through Messages (automatic doorbell). All are recorded below.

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
- Test performed: automated (`tests/unit/messages-executor.test.ts`, `tests/integration/instinct-imessage.test.ts`; no real Messages).
- **First live attempt, 2026-12-02: failed safely, then fixed.** Task `SOMI-20261202-TSSPCMBZ`: the send stopped in the prechecks about 3 s after approval and was reported as "couldn't find Instinct's handle". The effect was recorded as `prepared` (not sent), and the task fell back to the manual doorbell. A read-only probe (no `send` command) showed the real cause. This Mac's Messages has 6 accounts, and 3 of them answer property reads with "AppleEvent handler failed (-10000)". The script's account loop aborted on the first of these, and the catch-all mislabeled it. The iMessage account itself is enabled and connected, and `participant <handle> of <account>` resolves Instinct's handle. Fix (D-032): skip unreadable accounts; report a failed lookup (9003) and other precheck errors (9004) with Messages' own error text. The fixed prechecks, run against the real Messages with the `send` line removed, now pass. - **Second live attempt, 2026-12-02 (fixed build): the send worked.** Task `SOMI-20261202-K0G2FVKT`: row 10 written once → one iMessage accepted by Messages at 02:13:28Z (effect confirmed, receipt `accepted-by-messages`). It arrived in the user's existing Instinct conversation and was marked Read. But Instinct **replied in chat with a question** instead of acting: the D-025 fresh-check rule ("check the live site now") contradicted the connection test's "take no other action". Somi doesn't read chat, so it kept polling the `pending` row, as designed. After the user pasted the row's full instructions into the chat, Instinct completed row 10 with the expected `SOMI-ACK-D1488D45`, and Somi verified it at 02:28:04Z. Fix (D-033): no fresh-check rule in connection-test rows; the row and wake message now say Somi reads only the row and questions go there as `needs_input`. The earlier attempt's task (row 9) was cancelled by the user.
- **Third live attempt, 2026-12-02 (D-033 build): passed hands-off.** Task `SOMI-20261202-49A2AW6R`: approved 02:31:07Z → row 11 written once (02:31:09Z) → one iMessage accepted by Messages (02:31:11Z; effect confirmed) → Instinct completed the row at 02:31:50Z with the expected `SOMI-ACK-09CEF00F`, with no chat turn → Somi verified it at 02:32:43Z. The only user action was the approval.
Status: **verified-live (automatic doorbell)** for a harmless connection test. Not shown: real course-site tasks through this doorbell, Duo handling through the row, or behavior when Instinct asks in chat despite D-033.

Remaining blocker and next useful action: the user runs the automatic-doorbell live test. Real Instinct tasks ("Ask Sera to …") are usable with approval; keep them read-only until a posting flow with exact-text preview exists. Results are untrusted and may be stale; spot-check time-sensitive answers. Automatic doorbell (iMessage from the Mac via Messages scripting) remains unbuilt and needs separate authorization.

**Course-date lookups (course date → calendar, D-046):** **verified-live 2026-12-02** (one run; see the Muse calendar record below). Sera gets a read-only row asking for exactly one answer line (SOMI_DESIGN.md §9). Somi parses it in code; anything malformed, stale (CHECKED_AT before the task), past or conflicting waits for the user. Unverified: whether Instinct follows the one-line format reliably on real Ed, Canvas and Gradescope pages. Live run (user, 2026-12-02 17:27–17:31 PST, task kind `course_calendar`, CSE 311 "final exam"): Instinct answered in the exact one-line format on the first try. It was fresh (CHECKED_AT 17:29 PST, after the task started), cited an Ed post as SOURCE, and gave DATE=2026-12-14 with START, END and AUTHOR_ROLE all `unknown`. Somi parsed it, asked the `start_unknown` question (the user chose all-day), and went on. Still unverified: a run where Instinct reports a start time or a trusted author role, and Canvas or Gradescope as the source.

**Answer written into the status column (observed 2026-12-05, D-071).** Real read-only task "look up the date and time of the MATH 208 final exam on Canvas" (automatic doorbell, "Ask before: never"). Rows 59, 60 and 61 were each written once, and Instinct was woken by iMessage. Instinct then wrote its answer ("MATH 208 A final: Tuesday Dec 15, 2026, 8:30 AM, …") into the **status** column, not `completed` plus the answer in result. Somi stopped with "unrecognized status" and the chat said "Needs your OK". Agent's evidence: the local task records (status text truncated to 50 characters, activity times). The sheet itself was not read by the agent, so whether result and completed_at were also filled is unknown. Response: D-071. Two more of these rows came from follow-up chat messages that the model re-planned as new lookups; see D-071's open issue.

**Heads-up mirroring (D-052): verified by the user, 2026-12-02.** When Instinct texts the user a heads-up, it also appends a row to the "Heads-ups" tab of the task sheet (`time | title | details | source`). Somi only reads that tab (every 60 s in live mode, through the Google broker) and shows new rows as Sera bubbles and chat lines, marked untrusted. Test performed: automated only (`tests/integration/heads-ups.test.ts`, fake Google, no network). **Somi's live watch: verified by the user, 2026-12-02** (after the Check tab fix: the tab was found and bubbles appeared). Standing instruction: docs/INSTINCT_BRIDGE_SETUP.md → "Heads-ups tab".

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
- Polling: every 10 s for the first 3 minutes after the agent is woken (at most ~18 reads per task), then every 60 s by default; well within Sheets per-user read quotas. 429 responses back off and respect Retry-After.
- Apps left in Google "Testing" status get refresh tokens that expire after 7 days, so the user must reconnect weekly unless the app is published.
Test performed and observed result:
- Automated: fixture tests only (`tests/integration/muse-bridge.test.ts`, fake Google, no network).
- Live: **passed 2026-12-02** (user ran docs/MUSE_BRIDGE_SETUP.md; the agent read the local task record, which holds no credentials). Task `SOMI-20261202-T45Y5RR0` (`muse_connection_test`): approved 01:44:15Z → row 7 appended and read back 01:44:16Z (one `muse.create_row` effect, confirmed, no reconciliation) → one email sent 01:44:17Z (one `muse.send_email` effect, confirmed, Gmail message ID recorded) → Muse set completed with result `SOMI-ACK-048458A5` (the expected one-time code), completed_at 2026-12-02T01:45:26Z → Somi verified it on the second check, 01:45:49Z. Two earlier connection tests (2026-12-02 00:50Z) were cancelled at the approval card and wrote or sent nothing.
Status: **verified-live (Route B)**. What this proves: email from the user's verified address → Muse → sheet → Somi works for a harmless task. It does not prove Muse's behavior on real tasks or calendar actions.
Remaining blocker and next useful action: none for the bridge itself.

**Calendar events through Seori (course date → calendar, D-046):** **verified-live 2026-12-02** (one all-day event).
- Interface: the same row plus email, with a code-built instruction. Seori must search the calendar for the task ID first, create (or update) exactly one event without guests, and put the Google Calendar event link in result.
- Proof: a link matching `https://www.google.com/calendar/event?eid=…` or `https://calendar.google.com/calendar/…/event?eid=…`. Without it, the task waits for the user. Somi can't read the calendar itself (no Calendar scope).
- Unverified: whether Muse reliably searches by task ID and returns the event link, and how it handles "leave the calendar's default end" when no end time is announced.
- Live run (user, 2026-12-02, with "Ask before: never" on): Somi wrote Seori's row and email once each (4 confirmed effects in the whole task, no retries). Seori created one all-day event on 2026-12-14 (America/Los_Angeles) and returned a `https://www.google.com/calendar/event?eid=…` link, which Somi accepted as proof. The `calendar_workflows` mapping is stored (live). Grants: `policy:never_ask`, one for Sera's sheet/doorbell scope and a separate one scoped to `calendar:<event task ID>`. The user confirmed the event appeared. The run used the user's own primary calendar (saved as Somi's calendar), not a separate "Somi Test" calendar.
- Still unverified: a timed event (START known), the default-end behavior, the update path for a changed date, and the duplicate check against a real existing event.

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
Product / account type: the Anthropic API with the user's own API key (console.anthropic.com).
Model: Claude Haiku 5.5, `claude-haiku-5-5` (D-041). SDK: `@anthropic-ai/sdk` 1.16.0 (current on npm, 2026-12-02).
Official documentation verified (2026-12-02):
- Models overview: https://platform.claude.com/docs/en/about-claude/models/overview.md (ID without a date suffix; 1M context, 128K output)
- Effort: https://platform.claude.com/docs/en/build-with-claude/effort.md (`output_config.effort`; low–max; Haiku 5.5 default `medium`)
- Thinking: https://platform.claude.com/docs/en/build-with-claude/thinking.md (adaptive by default on Haiku 5.5; a thinking budget is a 400; non-default sampling values are a 400)
- Structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs.md (`output_config.format`, `zodOutputFormat`, `parsed_output`; refusal and max_tokens can still occur)
- Errors: https://platform.claude.com/docs/en/api/errors.md (429 `rate_limit_error`, 529 `overloaded_error` → `OverloadedError` in TypeScript)
- Refusals and fallback: https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback.md (Haiku 5.5 has no server-side fallback)
The installed SDK was also checked locally: the exports `OverloadedError`, `APIConnectionTimeoutError` and `messages.parse` exist, and `zodOutputFormat` emits a strict JSON schema.
Authentication mechanism: an API key in main, encrypted with safeStorage (Keychain-backed); never in the renderer, prompts, logs or the database.
Interface: `messages.parse` (plan) and `messages.create` (phrase), non-streaming, `maxRetries: 0`, 60 s timeout.
Data sent: recent chat with emails, phone numbers, Sheets links and IDs removed; the capability list; for phrasing, the task title and the agent's result as delimited untrusted text. No credentials, Sheet IDs, addresses or phone numbers.
Test performed and observed result:
- Automated: `tests/unit/claude-service.test.ts` with a fake SDK client; `tests/unit/model-planner.test.ts` and `tests/integration/model-planner-flow.test.ts` with a fake broker; no network.
- **Live, 2026-12-02 (user ran docs/MODEL_SETUP.md; confirmed by the agent from the local records):**
  - The user imported a key in Settings.
  - 4 planning calls, all `ok`, at 2,066–2,564 input and 51–134 output tokens each.
  - One read-only Sera request became task `SOMI-20261202-AH1027QP`, which ran **without an approval card**: grant `policy:auto`, activity "Runs without asking under the approval policy (policy:auto)", `readOnly: true` in the scope, the row written once, and one iMessage sent through the automatic doorbell.
  - Instinct completed the row about 33 s after the wake. One phrasing call (`ok`, 707 in / 77 out) rewrote the chat message in Somi's voice, followed by the code-written "✓ Verified by Somi" line.
  - About 12,500 tokens in total. The string `sk-ant` appears in no Somi database file.
- **Wording bug found and fixed (D-044):** the planner's reply said "Nothing's sent yet, so you can review it in Tasks first" for a task that ran automatically. Code now writes the running or waiting status line itself.
Status: **verified-live** (planning, the AUTO tier, a read-only bridge task, phrasing).

## Voice provider (ElevenLabs)
Product / account type: the ElevenLabs API with the user's own API key. The user has a subscription and enters the key in Settings → Voice. It was never requested in chat.
Required capability: speech to text for push-to-talk recordings; text to speech for Somi's own replies; listing the account's voices.
Official documentation verified (2026-12-02):
- Speech to text: https://elevenlabs.io/docs/api-reference/speech-to-text/convert
  - `POST https://api.elevenlabs.io/v1/speech-to-text`, multipart. `model_id` is required. Also used: `file` and `tag_audio_events`. Not used: `enable_logging=false`. The page says zero-retention mode "may only be used by enterprise customers" (D-058).
  - The transcript is in the top-level `text` field. Minimum 100 ms of audio; files under 5.0 GB.
- Models: https://elevenlabs.io/docs/overview/models.md
  - Scribe v3 (`scribe_v3`) is the current batch model; `scribe_v1` is deprecated.
  - The selection guide's low-latency row says to use `eleven_v4_turbo` (~100 ms median latency). `eleven_flash_v2_5` is the cost-effective low-latency option, with a 40,000-character limit per request.
  - Concurrency by plan: Free 2/4, Starter 3/6, Creator 5/10, Pro 10/20 (Multilingual/Flash), with separate STT limits.
- Text to speech: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
  - `POST /v1/text-to-speech/{voice_id}` with a JSON body of `text` and `model_id`. Query `output_format`; the default `mp3_44100_128` is the one used.
  - MP3 at 192 kbps needs Creator or above; 44.1 kHz PCM/WAV needs Pro.
- Voices: https://elevenlabs.io/docs/api-reference/voices/search
  - `GET /v2/voices` with `page_size` (max 100), `next_page_token` and `has_more`. Each voice has `voice_id`, `name` and `category`.
- Authentication: https://elevenlabs.io/docs/api-reference/authentication.md
  - The key goes in the `xi-api-key` header. Keys can be restricted by endpoint scope, credit quota and IP allowlist; a non-allowlisted IP gets a 403.
- Errors:
  - https://elevenlabs.io/docs/help-center/technical/api-error-code-400-or-401.md: `invalid_api_key` (401), `quota_exceeded`, `max_character_limit_exceeded`, `voice_not_found`.
  - https://elevenlabs.io/docs/help-center/technical/api-error-code-429.md: 429 with `too_many_concurrent_requests` or `system_busy`.
- SDK: `@elevenlabs/elevenlabs-js` exists (https://elevenlabs.io/docs/eleven-api/resources/libraries.md). It is not used (D-055).
Not confirmed by the docs (checked by the live test, or treated defensively):
- Whether Scribe accepts the browser's WebM/Opus recordings. The docs say "all major audio and video formats". **The live test will settle this.**
- The exact HTTP status for `quota_exceeded`. It is grouped under "400 or 401", so Somi maps the code word, and 402, to the credits message.
- The names of key permissions, and the maximum STT duration. Somi caps recordings at 60 s anyway.
- `eleven_v4_turbo`'s per-request character limit. Somi sends at most 1,000 characters.
Authentication mechanism: the key is pasted from the clipboard into main and encrypted with safeStorage (Keychain-backed). It is never in the renderer, prompts, logs, the database or the repo.
Interface: main only (`src/main/voice/`). The runtime never sees audio or the key. One request at a time, no automatic retries, a 45 s timeout.
Data sent: the push-to-talk recording (audio, in memory, dropped after transcription), and the text of Somi's own replies when "Speak replies" is on. Never agent results, heads-ups, credentials or links: links are replaced with "the link".
Test performed and observed result:
- Automated, with no network:
  - `tests/unit/elevenlabs-provider.test.ts` (fake fetch: request shapes, pagination, error mapping, no key in messages)
  - `tests/unit/voice-service.test.ts`
  - `tests/unit/voice-controller.test.ts`
  - `tests/integration/voice-pipeline.test.ts`
  - the e2e voice test in demo mode (fixture provider)
- **Live, 2026-12-02 (user):** the first push-to-talk attempt was refused: "ElevenLabs refused this request…", HTTP 403. The cause was Somi sending `enable_logging=false`, which is enterprise-only. That flag is now removed (D-058); a rerun is pending.
- **Live, 2026-12-02 (second test, user):** transcription worked. Two problems were reported and fixed in D-059: the cloned voice didn't sound right with `eleven_v4_turbo`, and push-to-talk stopped after the first use.
- Voice cloning docs (https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/professional-voice-cloning.md and the help center):
  - "All Professional Voice Clones (PVCs) will automatically train on the Flash v2.5, Turbo v2.5 and Multilingual v2 models."
  - "A clone on Eleven v4 may sound substantially different from the same clone on Eleven v3."
  - Most PVCs fine-tune on v4 automatically, otherwise manually.
  - Instant clone guidance per model: not stated.
- Data retention: without zero-retention mode, ElevenLabs may keep request audio and transcripts in the account's history, under the account's settings.
- The remaining manual checks are in docs/PROGRESS.md (M6 → Not yet verified).
- **Live, 2026-12-02 (after D-059): passed.**
  - The user confirmed voice works: repeated push-to-talk transcription (Scribe v3 accepts Chromium's WebM/Opus recordings) and spoken replies with a voice from their account on `eleven_v4_turbo`.
  - Local counters: 1,851 characters, 53.1 s.
  - Not exercised live: the denial path, a bad key, quota or rate limits.
- **Language (M10, D-076), docs re-read 2026-12-05:**
  - Speech to text: https://elevenlabs.io/docs/api-reference/speech-to-text/convert
    - The response has `language_code` (string, "The detected language code (e.g. 'eng' for English)") and `language_probability` (0–1).
    - The page's example shows `"language_code": "en"`, so the format is unclear. Somi accepts both ISO 639-1 and 639-3.
    - The request's `language_code` is optional and "Defaults to null, in this case the language is predicted automatically". Somi never sends it.
    - **Not yet seen live:** which format a real response uses.
  - Models: https://elevenlabs.io/docs/overview/models
    - `eleven_multilingual_v2`: 29 languages. `eleven_flash_v2_5`: those plus hu, no, vi.
    - `eleven_v3`: "70+ languages, including" a list. `eleven_v4`/`eleven_v4_turbo`: "90+ languages", with no list.
    - Somi's table (`TTS_LANGUAGES` in `src/shared/voice.ts`) counts v4 Turbo as the v3 list plus Flash v2.5's.
  - Text to speech: the body accepts `language_code` (ISO 639-1), "not supported for multilingual_v2 models" and ignored when unsupported. Somi doesn't send it; it picks a model that speaks the language.
Status: **verified-live** (push-to-talk speech to text; text to speech with an account voice). Connection state: demo (fixture), unconfigured (no key) or live (key stored).

## Spotify (D-065)
Product / account type: the user's own Spotify account, plus a Spotify developer app the user registers at developer.spotify.com/dashboard. Somi has no Spotify app of its own and ships no Client ID.
Required capability: find a playlist by name (yours first, then public), and start it in the Spotify Mac app.
Official documentation verified (2026-12-03):
- February 2026 Development Mode changes: https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide and https://developer.spotify.com/documentation/web-api/references/changes/february-2026
  - "All Development Mode apps require the app owner to have an active Spotify Premium subscription." If it lapses, the app stops working.
  - 5 users per new app. Other users must be added under User Management.
  - Still available: `GET /me/playlists` and `GET /search`. For search, the `limit` maximum was reduced from 50 to 10 (default 5). `GET /users/{id}/playlists` was removed.
- PKCE: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
  - `GET https://accounts.spotify.com/authorize` with `client_id`, `response_type=code`, `redirect_uri`, `state`, `scope`, `code_challenge_method=S256` and `code_challenge`.
  - `POST https://accounts.spotify.com/api/token` with `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id` and `code_verifier`. No client secret.
- Refresh: https://developer.spotify.com/documentation/web-api/tutorials/refreshing-tokens
  - Send `grant_type=refresh_token`, `refresh_token` and `client_id`. Keep the old refresh token if none is returned.
  - `invalid_grant` means expired or revoked.
  - Access tokens last 1 hour; refresh tokens last 6 months (concepts/access-token).
- Redirect URI: https://developer.spotify.com/documentation/web-api/concepts/redirect_uri
  - "`localhost` is not allowed."
  - A loopback IP literal registered without a port can take "the dynamically assigned port number" in the request. **In practice the dashboard rejected `http://127.0.0.1/callback` as "not secure"** (the user tried it, 2026-12-03), so Somi uses a fixed port: `http://127.0.0.1:47823/callback`.
- Scopes: `GET /me/playlists` lists `playlist-read-private`. Somi also asks for `playlist-read-collaborative`. Search lists no scope.
- Spotify Mac app scripting: the app's own dictionary (`sdef /Applications/Spotify.app`, read on this Mac) has `play track` ("Start playback of a track in the given context"), `player state`, `pause`, `next track` and similar commands.
Not confirmed:
- Whether `play track` with a playlist context starts playback for a Spotify Free account. Somi reports Spotify's own player state either way.
- Whether search results can contain null entries. Somi skips nulls defensively.
Authentication mechanism: PKCE in the system browser; the Client ID and tokens are encrypted with safeStorage in main. There is no revoke endpoint: Disconnect deletes the local tokens and points to spotify.com/account/apps.
Interface: main only (`src/main/spotify/`). The runtime asks main to resolve a name (`desktop.resolve` role `spotify`) and to play a validated URI (`play_spotify`).
Data sent: the playlist name as typed (for a search) and the access token. Nothing goes to the model except the user's own words.
Tests performed: automated only, with fakes:
- `tests/unit/spotify.test.ts`: link parsing, matching, the PKCE request shapes, refresh and `invalid_grant`, paging and the foreign-`next` guard, the search cap, 401/403, the osascript argv split, paused ≠ playing, Automation denied.
- `tests/integration/desktop-powers.test.ts`: the "play …" commands and the model route.
- No live Spotify request or playback was run (no developer app or Client ID exists yet).
Status: **implemented, not verified live.** Connection state: unconfigured (no Client ID or not signed in), live (signed in, live mode). Demo mode makes no Spotify request; pasted links still play.


## Wake word (D-068)
Product: local software only. No account, key or network service is involved.
Required capability: hear "Hey Somi" on this Mac (macOS arm64), from Electron, with no training, under a license that allows personal use and bundling.

**Chosen: sherpa-onnx keyword spotting (k2-fsa / Next-gen Kaldi).** Verified 2026-12-03:
- License: Apache-2.0 (https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE). The npm registry also lists `license = 'Apache-2.0'` for `sherpa-onnx-node` and `sherpa-onnx-darwin-arm64` 2.0.3 (`npm view`).
- Node binding: `sherpa-onnx-node` 2.0.3 has an optional dependency per platform. `sherpa-onnx-darwin-arm64` ships `sherpa-onnx.node` (arm64 Mach-O, built on node-addon-api/N-API, so ABI-stable across Node and Electron) plus `libsherpa-onnx-c-api.dylib` and `libonnxruntime.dylib`.
  - Checked on this Mac with `otool`: the addon links them via `@rpath` with `LC_RPATH @loader_path`, so the docs' DYLD_LIBRARY_PATH advice isn't needed when the dylibs sit beside it.
  - The npm packages have no install scripts.
  - Loaded in Node 26, in Electron 45's utility process (e2e), and in the signed hardened-runtime Somi.app (`npm run package` probe).
- The JS API (read in the package source): `new KeywordSpotter(config)`, `createStream()`, `stream.acceptWaveform({sampleRate, samples})`, `isReady`, `decode`, `getResult(stream).keyword` and `reset`. The addon binary contains the `keywordsBuf`/`keywordsBufSize` config keys; Somi passes the keyword that way, with no keywords file.
- Keywords must be pre-tokenized. keyword-spotter.cc says the spotter "reads keywords that are already split into tokens and never builds a BPE encoder". The keyword line format, from https://k2-fsa.github.io/sherpa/onnx/kws/index.html, is `tokens :boost #threshold @name`.
  - "HEY SOMI" was tokenized once with the model's `bpe.model` (sentencepiece in a scratch venv): `▁HE Y ▁SO M I`.
- Model: `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`, from https://k2-fsa.github.io/sherpa/onnx/kws/pretrained_models/index.html.
  - Download: https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2 (sha256 `f170013b…6561a`).
  - Its README declares `license: Apache License 2.0`. The docs page itself states no license.
  - Only the int8 encoder, decoder, joiner and tokens.txt are bundled (5 MB). Hashes are in `resources/wake/README.md`.

**Measured on this Mac (M-series, macOS 26):**
- **Detection, macOS `say` voices, medium sensitivity:**
  - "Hey Somi, what is on my calendar today?" → 1 hit;
  - "… Hey Somi." (Samantha) → 1 hit;
  - "Hey Siri … Somebody … Hey sunny morning, so many things" → 0 hits;
  - two LibriSpeech test clips (23 s) → 0 hits, at low, medium and high.
- **CPU:**
  - real-time harness: 3.6% of one core;
  - in the app (Electron app metrics, 30 s): the detector is 0.3%; the companion window is 1.6% with listening and 1.9% without.
- **Not measured:** real voices, accents, a noisy room and the false-trigger rate over hours. These are on the user's checklist.

**Rejected:**
- **openWakeWord** (https://github.com/dscripka/openWakeWord):
  - the code is Apache-2.0, but the pretrained models are CC BY-NC-SA 4.0 (model card: https://huggingface.co/davidscripka/openwakeword);
  - a custom phrase like "Hey Somi" needs training a model;
  - it is a Python library with no Node/Electron binding.
- **Picovoice Porcupine:** Home Assistant forum reports (https://community.home-assistant.io/t/fyi-picovoice-confirmed-free-tier-accesskeys-will-stop-working-after-june-30-2026/1012744) say free-tier AccessKeys stop working after 2026-06-30 with no non-commercial tier. The pricing page (https://picovoice.ai/pricing) couldn't confirm a free personal tier. Not verified free for personal use, so not used.

**Interface:**
- `src/wake/worker.ts` is a utility process, fed over a MessagePort from the companion window. Its protocol (`src/wake/protocol.ts`) carries only start, port, reset, ready, detected and error.
- `src/main/wake/` decides when it runs.

**Data sent:** none. Audio before the wake word stays in Somi's processes on this Mac and is never stored. After the wake word, the following utterance goes to ElevenLabs exactly like push-to-talk (see Voice provider).

**Tests performed:**
- `tests/unit/wake.test.ts`: the fixture detector with the real controllers, plus the real model on `say` audio.
- `tests/e2e/app.test.ts` "Hey Somi": Chromium's fake microphone through the full chain.
- No real-microphone check was done (it needs the user).

**Status:** implemented and verified locally with synthetic speech. Real-voice accuracy is not yet verified.
