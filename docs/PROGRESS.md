# Project Somi — Progress

Host used so far: macOS 26.6 (Apple silicon, arm64), Node 26.12.0, npm 11.20.0.

| Milestone | Status |
| --- | --- |
| M0 — Repository, contracts, fixtures | complete |
| M1 — macOS shell and companion | complete (manual Mac checks listed below are still pending) |
| Muse email/Sheets bridge (user-requested, outside the milestone order) | complete; **live connection test passed 2026-12-02** |
| Instinct bridge (manual doorbell) (user-requested, outside the milestone order) | complete; **live connection test passed 2026-12-01** |
| Instinct automatic doorbell (iMessage from this Mac) (user-requested) | complete; **live test passed hands-off 2026-12-02** (after fixes D-032, D-033) |
| M2–M7 | pending |

## M0 — Repository, contracts, and fixtures (complete)

### What works
- One npm package with a lockfile and the Electron 45 + React 19 + TypeScript 6 + electron-vite 6 toolchain. Node ≥ 24 is required (`engines`, `.nvmrc`).
- Scripts: `dev`, `demo`, `start`, `typecheck`, `lint`, `test`, `test:e2e`, `build`.
- Shared zod schemas and inferred types for every design contract (`src/shared/schemas.ts`): ConnectionMode, TaskStatus, EffectStatus, Evidence, ExamDetails, AgentJob, AgentResult, ActionReceipt, prefixed task/step/message/effect IDs, preferences, and renderer views.
- IPC contract (`src/shared/ipc.ts`) and main⇄runtime protocol (`src/shared/runtime-protocol.ts`), both validated.
- A fixture academic adapter and a simulated calendar adapter, both deterministic, plus a connection registry. Instinct, Muse, and Ed are registered as `unsupported`; Google Calendar and the model provider as `unconfigured`.
- docs/DECISIONS.md, docs/INTEGRATIONS.md, and this file.
- `.gitignore` covers `config/somi.local.json` and `.somi-data/`. `config/somi.example.json` contains placeholder values only.

### Checks actually executed
- `rm -rf node_modules && npm ci`: passed. `postinstall` downloaded the Electron binary.
- `npm run typecheck`, `npm run lint`, `npm test` (64 tests), and `npm run build`: all passed after the clean install.
- Deterministic fixture: `tests/unit/fixture-determinism.test.ts` runs the adapter 5× and the full workflow 3× in fresh databases and matches `tests/fixtures/demo-exam.expected.json`.
- IPC boundary: `tests/unit/ipc-boundary.test.ts` covers unknown channels, untrusted senders, extra keys, a malformed task ID, oversized text, an injected preference key, and a shell-like accelerator. Each is rejected and no handler is called.
- Missing credentials: `tests/unit/config-and-guard.test.ts` (no config → demo defaults) and the integration test "demo mode completes without credentials and with zero network attempts".

### Notes
- `fsevents` install-script warning from npm 11's allowScripts policy: an optional macOS file-watcher dependency of Vite. Builds and tests are unaffected. It was intentionally not approved.

## M1 — macOS application shell and companion (complete; manual Mac checks pending)

### What works
- **Main process** (`src/main/`):
  - Menu bar tray showing demo status, character state and active-task count, with Open Chat, Tasks, the Character submenu, Settings, and Quit.
  - Chat window: closing it hides it.
  - Transparent companion window with Companion/Compact/Hidden modes. It is draggable by its handle, and clicking it opens chat. It is shown with `showInactive` so it never steals focus, appears over full-screen apps, and is re-homed when a display is removed.
  - Configurable global show/hide shortcut, defaulting to `CommandOrControl+Shift+Space`. Registration failure shows in chat, Settings, and the tray, and the previous working shortcut is kept when possible.
  - Validated IPC: known channel, trusted sender URL, and zod payload are all checked.
  - Demo-mode `webRequest` block on the app session; permission requests denied by default; single-instance lock; navigation and `window.open` locked down.
- **Runtime** (`src/runtime/`, Electron utility process):
  - SQLite migrations and persistence for messages, tasks, steps, watches, effects, grants, preferences, and activity.
  - Scheduler driven by persisted `run_after` times; recovery of interrupted steps on start; an overdue watch is processed once after a long quit.
  - Effect journal (intent → in_flight → confirmed, with reconciliation of unknown/in_flight before any retry).
  - Permission gate revalidated on every write attempt; pause/resume/cancel with the design's transition table; demo network guard.
- **Deterministic demo request** "Show a demo exam task": five steps across the Academic and Calendar workers, including a persisted `waiting_external` phase, and a labeled DEMO receipt from the simulated calendar.
- **Renderer**:
  - Chat with suggestion chips, and a disabled voice button explaining it arrives in M6.
  - Tasks with status, current step, owner, last/next check, step list, exam details with evidence authority, DEMO RECEIPT card, and pause/resume/cancel.
  - Settings with display mode, always-on-top, shortcut, time zone, connections with truthful modes and reasons, and voice/privacy notes.
  - Persistent "Demo mode — no external actions" indicator.
  - Original vector companion whose animation is selected only by the derived character state; `prefers-reduced-motion` disables animation.
- **Desktop tools**: "Open <url>" (http/https only) and "Open <app>" (fixed bundle-ID table plus config allowlist, `execFile('/usr/bin/open', ['-b', id])`).

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck` and `npm run lint`: pass.
- `npm test`: 64 tests pass (unit and integration).
- `npm run build`: produces `out/main`, `out/preload`, and `out/renderer`.
- `npm run test:e2e`: 2 GUI tests pass against the built app, with real windows, an isolated temp data dir, and dry-run desktop tools.
  1. Launch without credentials, demo indicator visible, chat → task, companion portrait shows `working`/`waiting`.
  2. Hidden mode hides the companion window, and closing chat leaves it existing but hidden; the task still completes with a demo receipt.
  3. A second task is quit during `waiting_external`. The DB shows it persisted, and after relaunch it resumes to `succeeded` with both tasks and messages intact. Hidden mode persists, so no companion window is created.
  4. No "blocked network request" log lines appear in either launch.
  5. Shortcut test: an occupied accelerator shows a visible alert; choosing another in Settings registers it and persists it.
- `npm run demo` (no env overrides): builds, launches, creates its DB in `~/Library/Application Support/Somi Dev`, and exits on SIGTERM.
- Screenshots of chat, tasks (waiting and done), settings, companion, and compact mode were captured with Playwright and reviewed. No renderer page errors.
- Bugs found and fixed through these checks:
  - A runtime crash from an invalid `rowid` query (snapshot errors are now caught).
  - A renderer crash when leaving the Chat tab, because Chromium's `scrollIntoView` now returns a Promise that React mistook for an effect cleanup.

### Not yet verified (manual macOS checks, pending)
1. The menu bar icon appears, and every tray menu item works, including Quit (stops the runtime) and switching Character modes. Tray menus cannot be driven by Playwright.
2. Pressing the global shortcut actually toggles the chat window. Only registration was verified, not a physical keypress.
3. Real launches: "Open example.com" opens the default browser, and "Open Calendar" opens Calendar.app. Automated runs used dry-run mode.
4. Companion dragging, always-on-top over full-screen apps and across Spaces, and re-homing after unplugging an external display.
5. Background task state changes never steal focus from another app.
6. Reduced Motion (System Settings → Accessibility → Display) stops the portrait animation.
7. Sleep/wake: a task waiting across Mac sleep resumes once on wake. The logic is covered by tests through restart; real sleep has not been exercised.
8. Known limitation (D-011): a shortcut conflict with another app is not detectable on macOS.

### Unfinished / out of scope for M1
- No live model, Google, Ed, Instinct, or Muse access, by design. Their connections show unconfigured/unsupported.
- History deletion and disconnect flows (M7), onboarding (M7), and app packaging/signing (M7).
- M0+M1 were committed as `701a1ce` on branch `m0-m1-desktop-shell`.

### Exact next action
Run the 8 manual macOS checks above (`npm run demo`) and record results here. Then start **M2 — Live planning and specialist routing**: add the `ModelProvider` interface with the deterministic provider (wrapping `src/agents/demo-planner.ts`), check current official SDK docs before choosing the live adapter, and add Keychain-backed credential storage in main.

## Muse email/Sheets bridge (implemented; live test pending)

Requested 2026-11-28, after the user verified that Muse acts on email from their verified address against a Google Sheet row. Design: SOMI_DESIGN.md §4a. Decisions: D-013 to D-018.

**Inconsistency noted:** the request mentioned "existing M2 work", but this checkout has no M2 code (only `701a1ce`, M0+M1, and no other branches or changes). The bridge was built on M1 without touching M2 scope: no model provider. If M2 exists in another checkout, reconcile before merging.

### What works
- **Live mode:** a saved preference, applied on relaunch. `npm run demo` still forces demo. Demo needs no credentials and refuses every Google operation.
- **Google OAuth:** installed-app flow (loopback 127.0.0.1, PKCE S256, state check), refresh, revoke on disconnect, and detection of missing scopes. Client JSON is imported through a main-process file dialog. Tokens and the client are encrypted with Keychain-backed `safeStorage`, kept in main only, with no plaintext fallback.
- **Google broker in main:** five validated operations, error classification (uncertain vs definite), RAW appends (no formula evaluation), and an RFC 2822 builder that rejects header injection.
- **Muse task workflow:** approve → create row → send email → poll the row, built on the existing engine, permission grants, and effect journal. Behavior:
  - The task ID is unique: `SOMI-YYYYMMDD-XXXXXXXX`.
  - Rows are deduplicated by searching for the task ID, both before appending and when reconciling.
  - An uncertain email is never resent automatically.
  - Polling reads the exact row, falling back to a task-ID search if the row moved.
  - Row validation covers task ID, assignee, status vocabulary, non-empty result, and the connection-test code.
  - Waiting, completed, failed, and needs-input outcomes are distinct. An acknowledged question isn't re-raised. Expiry never resends.
  - The result is persisted and shown as untrusted text.
  - Pending checks resume after restart.
- **UI:** live banner, task approval and choice buttons, Muse result card with a row link, live receipts (Sheets row, Gmail message ID, or "confirmed by you"), and Settings sections for Mode, Google account, and Muse bridge, with an in-app setup guide.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, and `npm run build`: pass. (Correction, 2026-12-01: when this bridge was first written up, typecheck actually failed on a local `Snapshot` test type in `tests/e2e/app.test.ts` that had no `mode` field. That one-line test-only type was fixed at the checkpoint commit, and all five scripts were re-run and pass.)
- `npm test`: 105 tests pass, including 15 in `tests/integration/muse-bridge.test.ts` (fake Google, no network):
  - Approval gate; one row and one email; restart while waiting.
  - Restart between row and email; append timeout with and without the write applied.
  - Email timeout: no auto-resend across restart; "confirm sent" and "send again".
  - Muse failed, Muse needs-input, acknowledged question.
  - Unknown status, wrong code, reassignment, moved row.
  - Expiry; transient read errors; settings changed after approval; sender mismatch; not connected or not configured.
  - Hostile result text; demo refusal.
- Unit tests for OAuth (PKCE/state/CSRF rejection, scope check, refresh, invalid_grant, revoke), the secret store (ciphertext only, 0600, refusal without encryption), broker classification, and email encoding.
- `npm run test:e2e`: 3 GUI tests pass: the M1 demo flow, the shortcut failure path, and live mode without credentials (truthful status, no task, no Google request).
- Screenshot of live-mode Settings reviewed.
- Bug found and fixed by these tests: a user-confirmed email receipt was labeled with the adapter ID instead of `gmail`.
- Lint fix: the M1 e2e file had a lint error that the M1 check missed (I had read only the last output line). Fixed.

### Not yet verified
- **Live connection test through real Google and Muse:** not run. It needs the user's local credential setup (docs/MUSE_BRIDGE_SETUP.md).
- The real OAuth browser flow, the Keychain prompt, and real Gmail/Sheets responses. Covered only by fakes so far.
- Calendar actions through Muse are deliberately deferred to a later, separately authorized test.

### Exact next action
1. The user follows docs/MUSE_BRIDGE_SETUP.md (OAuth client → Connect → configure → **Test Muse connection** → Approve).
2. Then the agent reads the local task record (`SELECT status, output_json FROM tasks WHERE kind = 'muse_connection_test'` in the data dir's `somi.db`; it holds no credentials), records the outcome in docs/INTEGRATIONS.md, and marks Route B verified-live if it passed.

## Instinct bridge (manual doorbell) — 2026-12-01

Scope: Muse and Instinct integration only (user instruction). Checkpoint first: the Muse bridge was committed as `2824890` after fixing a test-only type error, the missing `mode` in the e2e `Snapshot` type.

### What works
- **Same bridge, second agent.** `MuseScope.agent` (`muse` | `instinct`). Instinct rows go to the same sheet and columns with `assigned_to = instinct`, and polling rejects any other assignee. Instinct scopes carry no email addresses. There is no sender check, because Somi sends Instinct nothing.
- **Intents:** "Test Instinct connection" / "test sera" (SOMI-ACK), "Ask Sera to …", "Ask Instinct to …", "Sera: …". Instinct needs only the spreadsheet and tab.
- **Plan:** approve (grants only `muse.create_row`) → create row (effect-journaled, dedupe by task ID, read back) → `bridge.manual_wake` → await result.
- **Row rules** for Instinct: pending-only, `in_progress` on start, this row only, Duo → `needs_input` "waiting for Duo", never write passwords or Duo codes, finish protocol.
- **Manual doorbell:** the task card shows `Somi task <id>. Row: <link> — follow the instruction in that row.` (since D-033, plus a line saying Somi reads only the row) with **Copy**, plus **I sent it — start checking**. There is no polling before that choice. Expiry (default 24 h) counts from it. The step is never repeated.
- **Duo:** a `needs_input` row mentioning Duo becomes "Sera (Instinct) is waiting for Duo…" with **I approved Duo — keep checking**. The row text is not echoed. The same wait is not raised twice.
- **Results:** shown as "RESULT FROM INSTINCT · UNTRUSTED TEXT".
- **Connection:** "Instinct (manual message + Google Sheet)". `unconfigured` in demo mode or without a sheet, otherwise `live`, with a reason stating that waking is manual.
- **Settings:** **Prepare Instinct test** button and a short explanation.
- **Docs:** SOMI_DESIGN.md §4 row and §4b; IMPLEMENTATION_PLAN.md milestone; INTEGRATIONS.md Instinct record; DECISIONS D-019–D-024; docs/INSTINCT_BRIDGE_SETUP.md (the user's manual live test).

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 116 tests pass. The 15 Muse bridge tests are unchanged and passing. New tests:
  - `tests/integration/instinct-bridge.test.ts`, 8 tests (fake Google, no network): approval gate; one row with the rules and the exact wake message; no Google calls while waiting for "I sent it", across a restart; polling after; restart while polling; uncertain append reconciled to one row; Duo `needs_input` surfaced without storing a code the row wrongly contains, then acknowledged once; wrong assignee rejected; expiry counted from "I sent it", no re-dispatch, doorbell step never repeated; sheet change after approval blocked; no task without the sheet, without Google, or in demo mode; connection label and reason.
  - `tests/unit/instinct-shared.test.ts`, 3 tests: intents, scope compatibility and validation, row instruction and wake text.
- Mutation check: disabling the assignee check, and auto-completing the doorbell, each made the new tests fail (1 and 5 failures). Both were restored.
- `npm run test:e2e`: 3 GUI tests pass. The live-without-credentials test now also sends "Test Instinct connection" and asserts the "not set up" reply and that no task is created.

### Live check (run by the user, 2026-12-01)
- The user ran docs/INSTINCT_BRIDGE_SETUP.md on build `0fa39ac`, signed in with their own Google OAuth client (Testing status; they had to add themselves as a test user first). Task `SOMI-20261202-CYFQ4KH1` **succeeded**: one row written (row 5), the user copied and sent the wake message by iMessage, Instinct wrote the expected `SOMI-ACK-B03C8905`, and Somi verified it about 90 s after "I sent it". The agent confirmed this from the local task record (task, steps, effect journal, activity). The Copy button and wake-message card were used in this run. Details: docs/INTEGRATIONS.md → Instinct.

- First real read-only task (Gradescope due dates this week), 2026-12-01: completed through the full path. The result claimed a check time before the task existed, so Instinct probably reused an earlier check. The row rules now require a fresh check plus its time (D-025; `tests/unit/instinct-shared.test.ts` asserts the rule). Details: docs/INTEGRATIONS.md → Instinct.

### Not yet verified
- Duo handling through the row: it didn't trigger, because Instinct's session was already signed in.
- Whether Instinct follows the new fresh-check rule (the next real task will show it).
- Any write action by Instinct (posting, submitting) through Somi. Nothing like that has been attempted.
- Muse's own live test is still pending (see above).

### Exact next action
1. Optional: another read-only Instinct task, to see whether the result now includes a fresh check time.
2. The Muse live connection test (docs/MUSE_BRIDGE_SETUP.md) is still pending; it now needs only the Muse email fields, since Google is connected.
3. Candidate next milestone, needing the user's authorization: an automatic doorbell via Messages scripting, behind the same approval and with a never-resend rule.

## Step 0 (2026-12-02): user's live results, confirmed from the local records

Source: `~/Library/Application Support/Somi Dev/somi.db` (read-only; tasks, steps, effects, activity; no credentials).
- **Muse connection test: passed. Muse is now verified-live.** `SOMI-20261202-T45Y5RR0`: one row (7), one email (Gmail message ID recorded), Muse wrote the expected `SOMI-ACK-048458A5`, and Somi verified it at 01:45:49Z. Details: INTEGRATIONS.md → Muse.
- **Instinct: another connection test passed** (`SOMI-20261202-X7N03DWJ`, manual doorbell, row 8, expected `SOMI-ACK-D83D5F4A`). This was not a read-only real task, so **D-025 (a fresh check time later than task creation) is still unverified**. A connection test's result is the code alone.
- A first look (before these runs) found only two Muse connection tests cancelled at the approval card. The runs above happened afterwards, in a Somi started at 17:43 PST.
- The user's decisions D2 (calendar events through Muse) and D5 (no invented end time) from docs/SOMI_DESIGN_REVIEWED.md are recorded as D-026 and D-027. D-026 changes the M3 plan, which must be reconciled before M3 starts.

## Instinct automatic doorbell (iMessage from this Mac) — 2026-12-02

### What works
- **Settings → Instinct doorbell:** Manual (default) or iMessage from this Mac, plus Instinct's handle (a phone number or email, normalized and validated in the renderer, the runtime, and main).
- **Plan:** approve → create row → `bridge.send_imessage` → poll. The approval card names the handle and says the message is sent from your Messages account. The grant covers the row and the one send. The handle is frozen in the scope; a change after approval blocks the send.
- **Executor (main, `src/main/messages.ts`):** `/usr/bin/osascript` via `execFile`, a fixed `on run argv` script, and the handle and text as the last two argv only. It revalidates the handle and the exact wake template, and refuses in demo mode, in dry-run, and off macOS. Timeout 90 s.
- **Outcomes:**
  - success → receipt "SENT VIA MESSAGES · DELIVERY NOT CONFIRMED", then polling
  - precheck failures (Automation denied, no connected iMessage account, unknown handle) and dry-run → the manual doorbell with the reason, the effect recorded as not sent
  - anything else → uncertain → `waiting_user` with "It was sent — start checking", "It was not sent — send again", "Copy and send manually", or Cancel
  - never an automatic resend, including after a restart
- Somi never reads Messages. The sheet is the only reply channel.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 133 tests pass (116 existing, unchanged and passing, plus 17 new):
  - `tests/unit/messages-executor.test.ts`, 6 tests: exact argv (constant script lines, then handle and text); 7 injection or out-of-template inputs rejected before running; an unvalidated hostile value stays a single inert argv element; no run in dry-run, demo mode, or on Linux; exit-code classification; handle normalization; template pattern.
  - `tests/integration/instinct-imessage.test.ts`, 11 tests: approval gate naming the recipient; exactly one send with the fixed text, then polling, with no resend after restart; uncertain → review → restart without resend → "it was sent"; "send again" sends exactly once more; "copy and send manually" switches to the manual doorbell; permission denied, not signed in, and dry-run → manual fallback; recipient change blocked; manual setting and missing handle; demo mode sends nothing.
- Mutation check: treating an uncertain send as not sent (3 failures), ignoring the manual takeover (4), and classifying unknown osascript errors as definite (1) were all caught. All were restored.
- `npm run test:e2e`: 3 GUI tests pass. The live-without-credentials test also asserts that the doorbell defaults to Manual in Settings.
- The fixed AppleScript compiles against this Mac's Messages dictionary (`osacompile` to a scratch file, without running it). Dictionary contents were checked with `sdef` (read-only). See INTEGRATIONS.md.

### First live attempt (user, 2026-12-02)
- It failed safely: nothing was sent, the effect was recorded as `prepared`, and the task fell back to the manual doorbell. The cause was unreadable Messages accounts aborting the account loop, mislabeled as an unknown handle (D-032). It was fixed, and a regression test was added. After the fix: typecheck, lint, `npm test` (134), build, and `test:e2e` (3) pass. The fixed prechecks were run against the real Messages app with the `send` line removed (read-only), and they pass.

- Second attempt, fixed build: **the iMessage send worked** (row 10; delivered and read in the user's Instinct conversation). Instinct then asked in chat instead of acting, because the fresh-check rule contradicted the connection test. After the user pasted the full instructions, Instinct completed the row and Somi verified `SOMI-ACK-D1488D45`. Fixed in D-033 (connection tests get no fresh-check rule; questions go in the row; the wake message says so). After the change: typecheck, lint, `npm test` (134), build, and `test:e2e` (3) pass.

- Third attempt, D-033 build: **passed hands-off.** Row 11 → one iMessage → Instinct completed the row 39 s later with no chat turn → Somi verified `SOMI-ACK-09CEF00F`. The only user action was the approval. Details: INTEGRATIONS.md → Instinct → Doorbell D.

### Not yet verified
- D-025 on a real read-only task (a check time later than task creation). Also unverified: the Automation prompt (which app it names), whether `participant <handle> of <account>` resolves Instinct, and delivery. Procedure: docs/INSTINCT_BRIDGE_SETUP.md → "Automatic doorbell".
- The Settings doorbell controls were checked in e2e only for their default value. Saving a handle and the full task flow were exercised through the runtime, not the GUI.

### Exact next action
1. The user runs one read-only "Ask Sera to …" task through the automatic doorbell, to check D-025 (a check time later than task creation) and the doorbell on a real task.
2. The agent confirms it from the local records and updates INTEGRATIONS.md and PROGRESS.md.

