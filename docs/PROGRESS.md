# Project Somi — Progress

Host used so far: macOS 26.6 (Apple silicon, arm64), Node 26.12.0, npm 11.20.0.

| Milestone | Status |
| --- | --- |
| M0 — Repository, contracts, fixtures | complete |
| M1 — macOS shell and companion | complete (manual Mac checks listed below are still pending) |
| Muse email/Sheets bridge (user-requested, outside the milestone order) | complete; **live connection test passed 2026-12-02** |
| Instinct bridge (manual doorbell) (user-requested, outside the milestone order) | complete; **live connection test passed 2026-12-01** |
| Instinct automatic doorbell (iMessage from this Mac) (user-requested) | complete; **live test passed hands-off 2026-12-02** (after fixes D-032, D-033) |
| Companion and UI pass (user-requested) | complete (manual Mac checks listed in its section are still pending) |
| M2 — Live model planner and approval policy (user-scoped) | complete; **live test passed 2026-12-02** (wording bug found live, fixed in D-044) |
| Course date → calendar (Sera finds it, Seori adds it) (user-scoped; replaces M3, covers M4/M5 course-date parts) | complete; **live test passed 2026-12-02** (all-day event) |
| M6 — Voice (ElevenLabs, push-to-talk) | complete; **live voice test passed 2026-12-02** after two live fixes (D-058, D-059); some manual checks still pending (listed in its section) |
| Desktop powers: any installed app, private windows (user request, D-060) | complete; **live check passed 2026-12-03** (TextEdit, Chrome incognito with example.com) |
| M7 — Personal distribution readiness | complete; **installed to /Applications on this Mac 2026-12-03** (signed, not notarized); manual checks in docs/REGRESSION_CHECKLIST.md still pending |
| M9 — Focus guard: site limits, nagging, blocking screen (user-scoped) | implemented 2026-12-05; Chrome scripts verified from the shell (normal + incognito); in-app checks pending (REGRESSION_CHECKLIST §8c) |
| M10 Part B — Bank viewing for Sera, money actions always ask (user-scoped) | implemented 2026-12-05; live check pending (you) |
| M10 Part A — Sticky reply language (user-scoped) | implemented 2026-12-05; live voice check pending (you) |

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


## Companion and UI pass — 2026-12-01 (user-requested; UI only)

Scope: interface only. No new integrations, no live model, and no voice. Design: D-034 and D-035, revised by D-036–D-039 after user feedback (rounds 2–5; D-039 models motion on the user's reference clip).

### What works
- **Character art, local only.** `npm run art:copy` copies 20 downscaled images into the gitignored `src/renderer/src/assets/character/`. `somi_images/` is gitignored. Without the art folder, the app builds, runs, and passes every test, using the vector portrait. `SOMI_EXCLUDE_ART=1` builds bundle no art.
- **Companion: Character look (default).** The transparent full-body Somi stands on the desktop with no box, as a puppet rig: the head and arm move on their own. It breathes, blinks, and glances toward the pointer. Each state has its own acting: planning thinks, working nods and keeps time, waiting droops, error glitches and slumps. While idle, Somi does one action every 6–14 s: look around, a full jointed wave (elbow and wrist, snapping poses), the claw, a red/green glitch, the flicker glitch-step, hop, stretch, or spark. It switches to the reach pose for needs-you (grab and hop) and done (wave, then happy). Seori and Sera tags float beside it while their tasks are active. A greeting plays once at launch. The empty part of the window lets clicks through.
- **Box look (optional)** in Settings → Character → Look: the framed face card, resting on the upright capri-face. Every framed picture (box and callouts) has a pink background; the blue-filled close-ups aren't used.
- **Dragging** works anywhere on the figure, the peek, or the card. A single click opens chat. **Double-click** dashes to the nearest screen edge into Compact: a wind-up, red/green speed streaks across the screen, and a glitch-in with a green flash. Double-click the peek to come back.
- **Status label** under the companion appears only when the pointer comes near.
- **Compact = peek.** Only the head shows, leaning in from the nearest screen edge, and it snaps back to an edge after a drag.
- **Tuck while you work** (default after 45 min of continuous use; Never/20/45/90 in Settings). Somi peeks from the edge until a 2-minute break, something needs you, a callout, or a click.
- **Callouts.** A non-focusable cut-in banner beside the companion for task done, needs you, Duo wait, and failed. Several events share one banner. Clicking opens the task, highlighted. Hidden mode shows none. The same events appear as keyboard-reachable notices in chat.
- **Restyle.** Chat, tasks, approval cards, agent results (construct tag plus purple-hatched UNTRUSTED), and receipts (verified = solid blue; DEMO = amber dashed, the only use of amber).
- **Reduce Motion setting** at the top of Settings. It also follows macOS Reduce Motion. When on: still poses, no greeting, no bobbing, no slides.

### How to run
`npm run art:copy` (optional, Mac only), then `npm run demo`.

### Checks actually executed (macOS 26.6, arm64), after the last code change
- `npm run typecheck`, `npm run lint`: pass.
- `npm test`: 190 tests pass (20 files). Companion-related:
  - `companion-expression`: state → expression, Seori/Sera surfacing, owner-label sync.
  - `companion-pose`: reach vs stand, distinct motions, Reduced Motion gives one still frame in every state, the in-app setting overrides macOS-off, art fallbacks, edge snapping on multiple displays.
  - `tuck`: continuous-use threshold, 2-minute break, short pauses, needs-you, off/compact/hidden, release.
  - `callouts`: once per event, Duo → Sera, Hidden mode → no banner, open/dismiss.
  - `character-art`: missing art → vector, no partial greeting, every used image is produced by `art:copy`, and no blue-filled close-up is used.
  - Idle life: actions only while idle and never under Reduced Motion, no back-to-back repeats with every action reachable, natural gaps, head-turn limits.
  - Interaction: a single click waits out the double-click window, a double click fires only the double action, the label's near/far boundary, and the dash span geometry for left, right, and already-at-edge.
  - IPC boundary rejections for `task:open` and `companion:drag`.
- `npm run build`: pass. `SOMI_EXCLUDE_ART=1` build: 0 character images in `out/renderer/assets`.
- `npm run test:e2e`: 5 tests pass with the art, and again with `SOMI_EXCLUDE_ART=1`. Companion test:
  - A press without movement doesn't move the window, while a drag moves it by exactly the pointer delta.
  - Compact gives a 120 px peek flush with a display edge, and Companion restores the earlier position.
  - The in-app Reduce Motion gives `data-motion=reduced`, a still pose, and 0 running animations.
  - Double-clicking the figure dashes into Compact, peeking flush with an edge; double-clicking the peek returns to the exact pre-dash position.
  - Box shows the face card.
  - With the art present, the rig performs an idle action within 9 s; with Reduce Motion on, none happens in 6 s.

  Callout test: once per event, not focusable and not focused, and clicking opens the right task. The callout e2e caught a real load race (empty banner), fixed in D-036.
- The reference clip was studied as frame sheets (overview plus dense frames around 15.5–20 s and 60–74 s). Arm poses for the wave and claw were screenshot-checked at each keyframe. A live dash run from mid-screen showed the window stretch to 534 px for the streaks, then a 120 px peek about 0.6 s after the double-click.
- Screenshots reviewed: greeting, idle, working, waiting, done (wave and happy), peek, box, settings, and no-art runs. Rig seam check at extreme poses (head ±10°, arm +64°/−12°, lids shut). A live 26 s idle observation saw look, wave, and spark fire.

### Not yet verified (manual macOS checks, pending)
1. Dragging with a real mouse or trackpad: the figure, the peek (it should snap to the nearest edge), and the box card. Automated tests drove the same IPC path with synthetic coordinates, not a physical pointer.
2. Click-through: clicking the desktop or another window through the empty part of the Character window works, and the figure itself still clicks and drags.
3. Always-on-top across Spaces and over a full-screen app, for the companion, the peek, and the callout banner.
4. Unplugging an external display while Somi is on it: Somi re-homes (a peek stays a peek), and the next callout appears beside it.
5. Reduce Motion, both the macOS setting and Somi's toggle: no greeting, still poses, no banner slide.
6. No focus stealing: while typing in another app, a finished task shows the banner without taking keyboard focus.
7. Double-click with a real mouse: the dash (streaks across the screen, glitch-in at the edge) looks right on your display, the stretched window never blocks clicks, and a single click still opens chat after a short pause. The label appears only as you approach.
8. Idle life on a real display: the rig looks natural at your scaling, the glance follows your pointer, and the blinking and idle actions feel right rather than busy.
9. Tuck while you work: with the setting at 20 min, work continuously and confirm Somi peeks from the edge, then comes back after a 2-minute break or a callout.

### Exact next action
Run the manual checks above. Next milestone per IMPLEMENTATION_PLAN.md: M2 (live model planner), when requested.

### Agents control board (2026-12-02, D-047)
- A new **Agents** tab (also in the menu bar menu) shows Somi's core, Seori (Muse), and Sera (Instinct) with heads from the user's designs. It highlights which one holds each active task (ON TASK, glowing head, status, step, open-task link, lit link line), each construct's last task, and its real connection state.
- Checks: `npm run typecheck`, `npm run lint`, `npm test` (252 tests, including 5 new `board` tests: lane by current step, approval on a Muse dispatch shows Seori, on-task ordering, last finished task per construct, connection state and planning), `npm run build`, and `npm run test:e2e` (5 pass, with and without the art; the demo task shows Somi's core on task and both constructs off task). Screenshots: idle board, core on task (demo), and a sample-data preview with Sera on task.
- Manual: in live mode, start a real Instinct or Muse task and confirm the right construct lights up and returns to idle with "Last: …" afterwards.

### Chat: live working line, result only (2026-12-02, D-048)
- The composer clears as soon as a message is sent; the text comes back only if the send fails and nothing new was typed.
- Each task shows as one live line in the chat ("Working on it… · step 2 of 5", "Waiting for the result · checking again at 12:47 PM", "Needs your OK" → Review in Tasks). When it finishes, the result replaces the line. Hand-off notes, approval details and the "✓ Verified by Somi" line stay in Tasks only.
- Checks: `npm run typecheck`, `npm run lint`, `npm test` (258, including 6 new `chat-timeline` tests), `npm run build`, and `npm run test:e2e` (5 pass). Screenshots of the demo task show the live line changing and then only the DEMO result.
- Manual: in live mode, send a Muse request and confirm the chat shows only the live line and then "Done …".

### Agents heads restyled (2026-12-02, D-049)
- Seori's head is redrawn on copy in Somi's flat cel style (palette, thick outline). Sera has lavender hair and is mirrored so she reads as distinct from Somi. Run `npm run art:copy` to regenerate the copies.
- Checks: `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (264 pass), `npm run test:e2e` (5 pass, with and without the art). A zoomed screenshot of the three heads was checked.

### Speech-bubble chat and heads-up bubbles (2026-12-02, D-053)
- **Works:**
  - Chat can be switched between the chat window and speech bubbles beside Somi, from the chat composer, Settings → Chat, or the menu bar.
  - In bubble chat, clicking Somi or pressing the shortcut opens a type-here bubble. Replies and live task status pop up as comic bubbles that point at Somi, follow her when dragged, and stay hidden in Hidden mode.
  - Sera's heads-ups are her speech bubble (head, DEMO and UNTRUSTED tags, source link) in the bubbles, in the callout window, and in the chat list.
- **Checks:** `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (289 pass, including the new `bubbles` tests for what shows and where the window goes, and IPC rejections for `bubble:layout` / `bubble:compose`), and `npm run test:e2e` (6 pass with and without the art). The new GUI test covers bubble chat: the chat window stays closed, the heads-up goes to the bubbles and not the callout, typing sends and clears, then the working line and the DEMO result, the window sits beside Somi, Hidden hides it, and switching back turns it off. Screenshots were checked for the heads-up, typing, working, the result, the window-mode callout and the chat list.
- **Manual:** on your desktop, check where the bubbles sit next to Somi (left and right of the screen, and when peeking), and that the shortcut opens the type-here bubble and focuses it.

### Seori's head from the long-haired design (2026-12-02, D-054)
- The control board's Seori head now comes from `images/Long-haired angular pink-blue character.png`. Run `npm run art:copy` to regenerate it.
- Checks: `npm run typecheck`, `npm run lint`, `npm test`, and a screenshot of the three board heads.

### Agent rows checked every 10 s at first (2026-12-02, D-050)
- Muse and Instinct rows are checked 10 s after the wake, then every 10 s (±10% jitter) for 3 minutes, then at the configured interval (default 60 s). At most ~18 extra Sheets reads per task; no model calls.
- Checks: `npm run typecheck`, `npm run lint`, `npm test` (including the new fast-window test in `tests/integration/muse-bridge.test.ts`), `npm run build` and `npm run test:e2e`, run on this change alone in a clean worktree.

## M2 — Live model planner and approval policy — 2026-12-02

Scope (user): Somi's own LLM, planning and routing to the existing Muse/Instinct bridges and desktop tools, and the approval policy. Out of scope: voice, the Ed-to-calendar workflow, new integrations, other agents.

### What works
- **Model:** Claude Haiku 5.5 (`claude-haiku-5-5`, defined once) through `@anthropic-ai/sdk` 1.16.0, called only from main (`src/main/claude.ts`).
  - Planning: `messages.parse` + `zodOutputFormat`, effort `medium`. Phrasing: `messages.create`, effort `low`.
  - No thinking, sampling or prefill parameters; `stop_reason` checked first; errors mapped by SDK class; `maxRetries: 0`.
  - The key goes clipboard → main → safeStorage. Settings shows only whether a key is saved. The runtime stays network-free.
- **Providers:** `ModelProvider` with `DeterministicProvider` (demo mode, or no key) and `ClaudeProvider` (live).
  - Demo mode never constructs a client.
  - Without a key, over budget, or in demo mode, the engine falls back to the deterministic planner, so fixed commands keep working.
- **Planner:** one planning call per turn; at most one retry, for unreadable output only.
  - Output `{reply, steps[]}` is re-validated with zod (strict, at most three steps), then each step is checked against the capability table.
  - An unknown capability or a wrong agent becomes no task, and Somi explains.
  - Steps become ordinary tasks through the existing planners, engine, grants and effect journal.
- **Approval policy** (SOMI_DESIGN.md §7a, D-042):
  - AUTO tasks get a `policy:auto` grant and an activity entry, and show `policy` on the task. ASK uses the existing approval card.
  - AUTO + NOTIFY is in the policy (no live capability yet).
  - Read-only rows carry the user's fixed clause.
  - Settings → Ask before: important actions only (default) / every agent task.
- **Phrasing:** finished Muse/Instinct tasks get one short call. The agent result is sent as delimited untrusted data (its own tags neutralized, identifiers redacted), and the reply only replaces the message text, followed by a code-written "✓ Verified by Somi …" line.
- **Limits:** a rolling 24 h token budget (default 200,000, in Settings); at most eight model calls per task; usage per call stored in `model_usage` (migration 0003; tokens only) and shown in Settings → Model.
- **Docs:** SOMI_DESIGN.md §6, §7 and §7a; IMPLEMENTATION_PLAN.md M2 "As built"; DECISIONS D-041–D-043; INTEGRATIONS.md "Language model provider" with the verified official pages; docs/MODEL_SETUP.md (the user's live test).

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 224 tests pass, including all existing Muse, Instinct, doorbell and UI tests. New tests:
  - `tests/unit/claude-service.test.ts` (7, fake SDK client): demo mode and no key never construct the client; the request shape (model ID, `medium`/`low` effort, json_schema format, no temperature/top_p/top_k/thinking, a user turn last); refusal, max_tokens and unreadable output become plain errors; SDK error classes are mapped without echoing their text or the key; emails, phones and sheet links are redacted while dates are kept; malformed requests are rejected.
  - `tests/unit/model-planner.test.ts` (14, fake broker): tier rules (read → auto; act → ask even when called "read"; a model-raised tier honored; unknown → ask; "every agent task" → ask; auto + notify with a test-only capability); the read-only clause; validation (unknown capability, wrong agent, extra fields, malformed output, an empty reply, more than three steps); refusal, max_tokens, rate limit, overload, network and auth each give one message and no retry; the budget makes no call; history redaction and role order; an agent result can't close its delimiter.
  - `tests/integration/model-planner-flow.test.ts` (9, real engine, fake Google and fake model): a read-only Sera request runs without asking, with the policy grant and the clause in the real row; act or write_external stops at the approval card; "every agent task" asks; an injected agent result creates no tasks or grants, and the evidence line comes from code; a rate limit gives one message while fixed commands work; no key falls back; the budget stops, explains and rolls over; prompts never contain sheet links, emails or phone numbers, and the database file never contains `sk-ant`; demo mode never uses the model.
  - `tests/unit/ipc-boundary.test.ts`: a key passed through the renderer, an invalid askBefore, and a budget below the floor are rejected.
- Mutation check: letting the model's effect not raise the tier (3 failures) and dropping "every agent task" (2 failures) were both caught, then restored.
- `npm run test:e2e`: 5 GUI tests pass.

### Live check (user, 2026-12-02)
- The user imported a key and used Somi in live mode. The local records show 4 `ok` planning calls and one read-only Sera task that ran without an approval card (`policy:auto`, `readOnly`, row and iMessage once each, completed in about 33 s), plus one `ok` phrasing call with the code-written evidence line. About 12.5k tokens in total; no key in the database files. Details: INTEGRATIONS.md → Language model provider.
- **Bug found and fixed (D-044):** for AUTO tasks, the model's reply said "nothing's sent yet, review it in Tasks", because code assigns the tier after the model replies. Code now appends one status line per created task (running now / waiting for your approval), and the prompt stops the model from describing approval state. New unit and integration assertions cover it.

### Not yet verified
- The Model settings controls are exercised only through typecheck and build; there's no GUI test for clipboard import, because it needs a real clipboard key.

### Exact next action
1. The user creates a key and runs docs/MODEL_SETUP.md (a question, plus one read-only Sera task by chat).
2. The agent confirms it from the local records (tasks, grants, `model_usage`; no prompt text or key stored) and records it in INTEGRATIONS.md.
3. Next milestone candidate: the calendar step through Muse (D-026), which would use the AUTO + NOTIFY tier with a saved calendar.

## Step 0 (2026-12-02): routing change committed
`a9fdb48` holds only `src/agents/persona.ts`, `src/agents/capabilities.ts` and the D-045 entry. The other session's uncommitted D-040 lines, `DashFx.tsx` and `styles.css` were left untouched.

## Course date → calendar (Sera finds it, Seori adds it) — 2026-12-02

### What works
- **"When is my CSE 311 midterm? Put it on my calendar"** plans one workflow task (`course_calendar`). Steps: Sera's read-only lookup (row, doorbell, poll) → validate → check for an existing event → approve → Seori's row, email and poll → verify the event link.
- **Validation** (`parseAnswerLine`): the fixed answer line; every problem waits for the user with Sera's raw text shown as untrusted. TZ unknown → the saved zone; START unknown → all-day or cancel; END unknown → no end, plus "End time not announced"; DST-safe times.
- **Seori's instruction** is built by code from validated fields only, with the guards (pending-only, search by task ID, no duplicate, event link in result). There's an update path for a changed date.
- **Tiers:** AUTO + NOTIFY for the saved calendar + an instructor/TA source + a known start; otherwise a preview card (exact event and evidence). Grants are resource-scoped, so Sera's lookup grant can't authorize Seori's write.
- **Duplicate handling:** the `(course, item) → event` mapping (migration 0004). The same date asks before adding another; a new date asks, then updates the original event.
- **Restart** resumes at the persisted step. Cancel between A and B means B never runs. A missing event link → `waiting_user`, never re-dispatched.
- **Settings** gets "Calendar for Seori's events". The Tasks view gets a calendar preview card and an untrusted raw-text block.
- **Demo:** "When is my DEMO 101 midterm? Put it on my calendar" runs on fixtures with the demo calendar, labeled DEMO.
- **Docs:** SOMI_DESIGN.md §9 rewritten and §4 rows; IMPLEMENTATION_PLAN.md (M3/M4/M5 reconciled, plus this milestone); DECISIONS D-046; INTEGRATIONS.md (Instinct and Muse calendar records); docs/CALENDAR_SETUP.md.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 247 tests pass (225 existing, all passing, plus 22 new):
  - `tests/unit/course-date.test.ts` (13): a valid line; each field missing or malformed; injected instructions in QUOTE (kept in one quoted line) and LOCATION (dropped); a past date, stale and future CHECKED_AT, conflicting dates; TZ unknown → preference; START unknown; END unknown → no end; DST days (2027-03-13/14, 2027-11-07; a gap time rejected; a repeated time → the earlier instant); Seori's instruction (task ID, guards, no invented end, Sera's text only as quoted data); the update path; Sera's answer-line request; event-link recognition; workflow input parsing and `matchesSavedResource`.
  - `tests/integration/course-calendar.test.ts` (9, real engine, fake Google, Messages and model): AUTO + NOTIFY end to end; Sera's grant can't authorize Seori's write; student author, no saved calendar, or a different calendar → preview; invalid answer → `waiting_user` with raw text; START unknown → all-day → preview; no event link → `waiting_user` with no re-dispatch; restart between A and B and while waiting on B; cancel between A and B; the same item twice → asks; a changed date → the update path; demo mode on fixtures.
- Mutation check: removing the grant-resource filter (7 failures), ignoring the author role (1), and skipping the event-link check (1) were all caught, then restored.
- `npm run test:e2e`: 5 GUI tests pass.

### Live check (user, 2026-12-02; confirmed from the local records, read-only)
- The user reported "I ran the calendar live test and it worked." The task was "CSE 311 final exam" (`course_calendar`). It ran from 17:27 to 17:31 PST and **succeeded**, with all 11 steps passing.
  - Sera's lookup: one row and one iMessage. Instinct's answer came on the 13th check, in the exact one-line format, fresh, with an Ed source. START, END and AUTHOR_ROLE were `unknown`.
  - Validation asked `start_unknown`, and the user chose **all-day**. The duplicate check found no earlier event.
  - "Ask before: never" was on, so approval logged `policy:never_ask` for `calendar:<event task ID>`. No preview card was shown.
  - Seori got one row and one email. It answered on the 7th check with an event link, and `verify_event` accepted it.
  - The mapping is stored: live, 2026-12-14, all-day, America/Los_Angeles.
  - Effects: 4, all confirmed, none repeated.
- **Differences from the procedure:** it used the user's own calendar rather than a separate "Somi Test" calendar. It also ran with "Ask before: never", so the preview card wasn't exercised live.

### Not yet verified
- A timed event (START known), an instructor or TA source, the live preview card, the update path for a changed date, and a real duplicate.
- The calendar preview card and the Settings field are covered by typecheck and build, not by a GUI test.

### Exact next action
- Optional live follow-ups: a date with a known start time, with "Ask before" set back to *important*, to see the preview card; then ask for the same item again to see the duplicate question.

## "Run tasks without asking me" switch — 2026-12-02 (D-051)
- **What works:** Settings → Model → a checkbox (with a one-time confirmation) sets `askBefore: 'never'`. Every known capability runs with no approval card (grant `policy:never_ask`, plus an activity entry). Fixed commands and the calendar workflow's preview are skipped too. Uncertain sends, failed validation, duplicate or missing-link questions, Duo and the manual doorbell still come to the user. Unknown capabilities are still refused.
- **Checks actually executed:** `npm run typecheck`, `npm run lint`, `npm run build` pass. `npm test`: 263 pass, including the new `tests/integration/never-ask.test.ts` (5): the policy; an action step runs with `policy:never_ask`; a fixed command skips its card; a student-sourced calendar event is added without a preview while a malformed answer still asks; an uncertain email still asks and isn't resent. The IPC boundary test's invalid example changed from 'never' to 'sometimes'. `npm run test:e2e`: 5 pass.
- **Live (2026-12-02):** the user turned the switch on in the real app and confirmed it works.

## Sera heads-ups as Somi speech bubbles — 2026-12-02 (D-052)

### What works
- **The watch:** a standing read-only watch on the task sheet's "Heads-ups" tab: every 60 s in live mode, one check at start and after sleep, quiet backoff on read errors (Retry-After respected), and paused on a header mismatch with a clear error.
- **Dedupe** by content hash, persisted: the first enable records silently; after a relaunch, only unseen rows from the last 24 h get bubbles.
- **Display:** a Sera bubble through the callout window (queued one at a time, never focused, none in Hidden mode); a chat line "SERA HEADS-UP · UNTRUSTED TEXT" with details and an https source; a list on the agents board.
- **Safety:** capped fields, https-only source, code-like fields hidden ("Hidden: looked like a code"), and no tasks, steps, grants or model calls.
- **Settings:** on/off (default off), tab name (default "Heads-ups"), Check tab, and the watcher's status.
- **Demo:** a fixture heads-up (DEMO), with no Google calls.
- **Docs:** SOMI_DESIGN.md §4b; DECISIONS D-052; INTEGRATIONS.md (Instinct: heads-up mirroring verified by the user, 2026-12-02); docs/INSTINCT_BRIDGE_SETUP.md (standing instruction).

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 276 pass, including the new `tests/integration/heads-ups.test.ts` (10, fake Google, no network): a new row → one bubble and one chat line, and the next poll → nothing; reordered or deleted rows → no repeats, an edited row → new; first enable → no backlog bubbles; relaunch → only unseen rows from the last 24 h bubble; header mismatch → a clear error and no further reads until settings change; read errors → backoff (Retry-After, then 2 min doubling) and no bubble; injected instructions → no task, step, grant, model call or chat message, and a `javascript:` source is dropped; code-like fields hidden and long fields capped; Hidden mode → no bubble but listed, and two at once are queued; demo → fixture with no Google calls; switched off → no Google calls.
- `tests/unit/ipc-boundary.test.ts`: `headsups:check-tab` rejects a smuggled sheet ID and an empty tab name.
- Mutation check: no silent backlog (1 failure), Hidden mode ignored (1), and polling a bad header (1) were all caught, then restored.
- `npm run test:e2e`: 5 GUI tests pass.

- **First live try (user):** Check tab said "no tab named heads-up". The old check gave up on the first failed read, without listing tabs or tolerating spelling differences. Fixed: Check tab now lists the sheet's tabs, matches close spellings (case, spaces, hyphens, plural) and saves the exact name; a real miss names the existing tabs. New `tests/unit/heads-up-check.test.ts` (4). After the fix: typecheck, lint, `npm test` (280), build and `test:e2e` (5) pass.

### Live check (user, 2026-12-02)
- After the Check tab fix, the user turned the watch on with their real Heads-ups tab and confirmed it works (bubbles appear).

### Exact next action
1. None for this milestone. Optional: watch a few real heads-ups from Instinct over the next days for false "looked like a code" hiding.

## M6 — Voice (ElevenLabs, push-to-talk) — 2026-12-02

Scope (user): voice in and out for Somi's existing chat; Muse and Instinct only, no new agents. Plus the M6 polish items: reduced motion, keyboard navigation, display changes and full-screen behavior.

### Step 0
- The fast-polling change (D-050) was committed on its own as `092975f`, after typecheck, lint, test (289), build and test:e2e (6) passed in a clean worktree holding only that change.
- DECISIONS.md had no duplicate D-049 left: the never-ask decision was already renumbered to D-051 in `12d574d`, and nothing referred to the old number. No change.

### What works
- **SpeechProvider** (`src/main/voice/provider.ts`): ElevenLabs (Scribe v3 speech to text; `eleven_v4_turbo` or `eleven_flash_v2_5` text to speech; voices from `/v2/voices`) and a fixture provider for demo mode and tests. All calls happen in main; the runtime stays network-free.
- **Push-to-talk** (D-056): hold ⌥Space (configurable) or hold the mic button in chat or the type-here bubble (Space or Enter also hold it from the keyboard).
  - Main arms the session, and the permission handler allows audio only for that window.
  - Release, the 60 s cap or Send stops it; Esc cancels.
  - The mic button can't start capture from a hidden or unfocused window; only the shortcut can while Somi is hidden.
- **Listening state:** the character's listening pose, a "Mic on" badge on the companion, and a listening line with Send and Cancel. Transcribing and speaking lines too; the speaking line has Stop.
- **Same pipeline:** the transcript appears in the input and goes through `chat:send`, exactly like typing.
- **Spoken replies** ("Speak replies", off by default): Somi speaks only the new `speech` text (migration 0006), which holds Somi's own words. Agent results, heads-ups and links are never spoken (D-057). Stop or Esc stops it at once.
- **Cancel by voice:** "cancel that task" / "stop the task" cancels the newest unfinished task through the Cancel button's code. The button and the chat reply now give the same report: what had already gone out, and what is unconfirmed.
- **Settings → Voice:**
  - the key: import from clipboard, replace, remove, Test (Keychain-encrypted like the Claude key)
  - voice picker (the account's voices), speech model, "Speak replies", and the push-to-talk shortcut
  - microphone status, with how to re-enable it in System Settings
  - this month's usage estimate
- **Connections:** a Voice row showing demo, unconfigured or live.
- **Polish:**
  - Reduce Motion stops the listening pulse but keeps the indicator.
  - Chat tabs move with the arrow keys; the conversation is a focusable `log` region.
  - The bubbles reposition on display add, remove and change, and the companion stays on screen.
  - The companion and bubble windows already show over full-screen apps.
- **Docs:** SOMI_DESIGN.md §12 (and the §2 row, open questions); IMPLEMENTATION_PLAN.md M6; DECISIONS D-055/D-056/D-057; INTEGRATIONS.md (ElevenLabs record); `build/mac-info.plist` (NSMicrophoneUsageDescription for packaging).

### How to run
- Demo (no key, no microphone, no network): `npm run demo`, then hold the mic button in chat. Somi "hears" a fixture sentence, labeled DEMO, and spoken replies play a short tone.
- Live: `npm run build && npm start`, live mode, then Settings → Voice:
  1. Copy your ElevenLabs API key, then Import key from clipboard → Test → Load my voices → pick one.
  2. Optionally turn on Speak replies.
  3. Hold ⌥Space and talk.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `npm test`: 359 tests pass (289 before M6, plus 70 new or extended). No test makes a real ElevenLabs call: providers use a fake fetch or the fixture.
  - `tests/unit/voice-service.test.ts` (22):
    - No capture from a hidden or unfocused window without the hotkey; the hotkey works while hidden.
    - Audio only, for the armed window, until the session ends or expires.
    - The mic prompt runs on first use only. Denied → a System Settings explanation, the mic never opens.
    - A missing key → unconfigured, no prompt, no provider. A rejected key → one message, no retry.
    - Transcript normalization; one transcription per recording.
    - Speech: only new Somi messages with speech text. "Speak replies" off → silence. Stop during a request and during playback; Esc.
    - Demo uses the fixture. Usage resets monthly. The key never appears in status or console output.
  - `tests/unit/elevenlabs-provider.test.ts` (16): request shapes (URL, `xi-api-key`, `scribe_v3`, the TTS body, voice pagination); HTTP error mapping without echoing response text; network and timeout made once; abort → cancelled; no key in errors; key format.
  - `tests/unit/voice-controller.test.ts` (12): the hotkey press focuses and starts; the key release stops; key repeat is ignored; the 60 s cap; Esc cancels and unregisters; `isPttRelease` cases.
  - `tests/integration/voice-pipeline.test.ts` (7, real engine): a voice request and the same typed request produce **identical planner input** and the same task; demo fixture; the planner reply is spoken; agent results are never spoken (phrased, and when phrasing fails); **cancel by voice reports the same outcome as the button** (row and email already sent); nothing running; longer sentences go to the planner.
  - `tests/unit/ipc-boundary.test.ts` (+13): the key can't pass through the renderer; a renderer can't claim a hotkey session; audio must be 1 byte–5 MB of `Uint8Array` with a known type and a duration ≤ cap; no text to speak from the renderer; the sender's window id reaches the handler.
- Mutation check: removing the mic-button visibility gate (1 failure), letting any window use the mic (4), speaking agent results verbatim (1), adding the result to phrased speech (1), and Stop not aborting the request (1) were all caught, then restored.
- `npm run test:e2e`: 7 GUI tests pass. The new one runs in demo with the fixture provider:
  - Holding the mic shows the listening line and the companion's "Mic on" badge, and releasing sends the fixture transcript as the user message.
  - With speak replies on, a reply puts Somi in speaking, and Stop returns it to idle.
  - The mic button in the hidden chat window is refused (`not_allowed`).
  - Settings shows voice `demo`.

### Live finding (user, 2026-12-02): push-to-talk transcription refused
- The key had Text to Speech, Speech to Text and Voices: read. Talking showed "ElevenLabs refused this request…" (HTTP 403), and nothing was written down.
- **Cause:** Somi sent `enable_logging=false` (zero retention), which ElevenLabs allows only for enterprise accounts.
- **Fixed in D-058:** the flag is removed. Errors now show ElevenLabs' code word and the HTTP status.
- **Checks after the fix:** `npm run typecheck`, `npm run lint` and `npm run build` pass; `npm test` 360 pass (one new test, for the code-word suffix); `npm run test:e2e` 7 pass.
- **Rerun pending:** check 1.

### Live finding (user, 2026-12-02, second test): wrong-sounding clone; push-to-talk stopped after the first time
- **Local records (read-only):** voice "Somi" (`LLixd6Ypw1HCeuigXv3O`) with `eleven_v4_turbo`; 179 characters spoken and 28.5 s transcribed this month. So transcription worked after D-058.
- **Fixed in D-059:**
  - The model choice now explains clones (Flash v2.5 and Multilingual v2 are trained for them; v4 may sound different), and a Preview button was added.
  - The hotkey activates Somi so the key release arrives.
  - A release while the microphone is opening is no longer lost.
  - Timers and listeners belong to one session.
  - A recording that never arrives is dropped after 15 s, and an expired session can't block the next press.
- **Checks after D-059:**
  - `npm run typecheck`, `npm run lint` and `npm run build` pass; `npm test` 365 pass.
  - `npm run test:e2e` passed 7/7 in two full runs after the fix, and the voice test alone passed 6 of 6.
  - Mutation check: removing the session guard on old timers, the stale-session drop, or the delivery watchdog each failed a test.
  - **Observed flakes before the fix:** the voice test failed twice out of about 12 runs, when another app took focus on the test host (the test now re-focuses the window). The live-mode test failed once in about 9 full runs: the reply was the demo fallback instead of "Muse is not set up yet". It passed 5 of 5 when run alone, and the cause wasn't found.

### Live check passed (user, 2026-12-02, after D-059)
- The user reported "it works now".
- **Local records (read-only):**
  - 9 user messages since the fix.
  - This month: 1,851 characters spoken, 53.1 s transcribed.
  - Settings: "Speak replies" on, a different account voice ("Somi v2"), `eleven_v4_turbo`, ⌥Space.
- **What this covers:** checks 1 (real microphone, repeated push-to-talk), 2 (the permission prompt, which was answered), 5 (a real voice) and 6 (Scribe accepts the browser's WebM/Opus).

### Not yet verified (manual checks on your Mac; items 1, 2, 5 and 6 were covered by the live check above)
1. **Real microphone:** hold ⌥Space in another app (say Safari) and say "When is my CSE 311 midterm?".
   - Somi's input comes up with the listening line and the Mic on badge.
   - On release, the words appear and go to chat.
   - Also check a quick tap (under 0.3 s) says "Hold the key…".
2. **Permission prompt:** on first use, macOS asks for microphone access (in development it names "Electron"). Allow it, and it shouldn't ask again.
3. **Denial path:** System Settings → Privacy & Security → Microphone → turn Electron off, then hold ⌥Space.
   - Somi explains how to turn it back on, and typed chat still works.
   - Turn it back on afterwards.
4. **Bad key:** import a deliberately wrong key (for example, your real key with the last character changed), then click Test.
   - It should say ElevenLabs rejected the key, and typing still works.
   - Then re-import the real key.
5. **Real voice:** Test → Load my voices → pick one → Speak replies on → type "hello". You should hear the reply in that voice. Press Esc mid-sentence, and also click Stop: speech stops at once.
6. **WebM/Opus to Scribe:** step 1 confirms ElevenLabs accepts the browser's recording format. The docs don't name it.
7. **Release detection:** hold ⌥Space for about 5 s while another app is focused, and confirm the release (not the 60 s cap) ends recording. Also try it in bubble chat.
8. **Hidden:** with display mode Hidden, the mic button path is unavailable, and ⌥Space still works (it opens the chat window with the listening line).
9. **Full screen and displays:** with an app in full screen, ⌥Space shows the listening state. Unplug or plug in a display while the companion is on it, and the companion and bubbles stay on screen.
10. **Usage:** after a few spoken replies, Settings shows plausible character counts. Compare with the ElevenLabs dashboard.
11. **Reduce Motion:** turn it on, and the listening pulse stops while the indicator stays.

### Limitations
- **Missed release:** the hold is detected through Somi's focused window (D-056). If macOS doesn't give Somi focus in time, the release is missed, and recording ends at 60 s, on Send, or on Esc (which cancels).
- **⌥Space conflicts:** it may clash with another app's shortcut. macOS doesn't report conflicts with other apps (D-011), so change it in Settings if needed.
- **Prompt wording:** the development microphone prompt shows Electron's wording until packaging (M7) applies `build/mac-info.plist`.
- **Usage is an estimate,** counted locally.
- **Esc while Somi speaks or listens** briefly takes Esc from other apps.

### Exact next action
1. Run the manual checks above and tell me the results (no key in chat).
2. Next milestone: M7 (personal distribution readiness: packaging, `NSMicrophoneUsageDescription` via `build/mac-info.plist`, signing if you choose to distribute).

## Desktop powers: open any installed app, private windows — 2026-12-03 (user request, D-060)

### What works
- **Any installed app:**
  - "open vs code", "launch System Settings", "open calc" resolve against the .app bundles found in the five application folders (one level of subfolders). This Mac: 80 apps in 4 ms.
  - Several matches → "Which one did you mean: …?" (at most 5). No match → Somi says so.
  - Main launches only a scanned bundle, with `open -b <id>` (or `open -a <bundle path>`).
  - Settings → Desktop shows the app count and has a **Refresh app list** button.
- **Private windows:**
  - "open a private window", "open a private window with example.com in chrome", "open example.com in incognito", or the model's `desktop open_private`.
  - Flags come from a code-owned table: Chrome, Brave, Chromium, Vivaldi `--incognito`; Edge `--inprivate`; Firefox `--private-window`.
  - Safari, Arc and other browsers get "not supported" plus an offer of a normal window.
  - The URL stays out of the task and step titles, the result detail, the activity log and the stored step. The chat keeps what you typed.
- **A page in a named browser:** "open example.com in Firefox", or the model's `desktop open_url_in`.
- **Default browser:** Settings → Desktop → "Browser for private windows and links" (default: the system default browser).
- **Routing:** one new PLAN_SYSTEM rule sends apps, private browsing and "open X in <browser>" to Somi itself (desktop steps), never to Sera or Seori. No app list or settings go into the prompt.
- **Removed:** `KNOWN_APPS` and the `desktop.allowedApps` config. Old config files still load (test).

### Checks actually executed
- `npm run typecheck`, `npm run lint`, `npm test` (416 pass), `npm run build`, `npm run test:e2e` (7 pass).
- **New tests** (fake execFile and a fixed app list; nothing launched):
  - `tests/unit/desktop-tools.test.ts`:
    - resolution: exact, alias, prefix, ambiguous, none, and duplicate copies
    - `../../bin/sh`, `/bin/sh`, a `.command` file, a swapped bundle ID and names with shell characters are all rejected
    - each browser's flag; Safari is refused with no launch
    - `javascript:`, `file:` and credential URLs are rejected
    - private results never contain the URL
    - scanning real XML and binary Info.plists in a temp folder
    - an old config's `allowedApps`
  - `tests/integration/desktop-powers.test.ts`:
    - fixed commands and model steps end to end
    - the activity, effects and steps tables hold no URL after a private window (a mutation check confirmed the test fails without the scrub)
    - the default and Settings browser are used
    - a raised tier isn't lowered
- **Live check on this Mac (2026-12-03):**
  - The built app ran in demo mode with a throwaway data folder and desktop dry run off. I sent "open TextEdit", then "open a private window with https://example.com in chrome".
  - Both tasks succeeded with `dryRun: false`: `open` exited 0 for TextEdit (`-b com.apple.TextEdit`) and for Chrome (`-na …/Google Chrome.app --args --incognito https://example.com/`).
  - The second task's stored step had `url: null`, and the activity log held only `desktop.open_private`.
  - I can't see the screen, so I did not visually confirm that the window was incognito. Please check that it was.

### Not verified
- Edge's `--inprivate` on macOS: Microsoft documents it only for Windows.
- Vivaldi, Brave, Chromium and Firefox launches, because they aren't installed here. Installed browsers: Brave Browser, Google Chrome, Safari. Brave wasn't launched.
- Whether a browser already running with a different profile honors `-n` the same way Chrome did.

### Exact next action
M7 (Part B of the same request), below.

## M7 — Personal distribution readiness — 2026-12-03

Scope (user): a real Somi.app installed in /Applications on this Mac, for personal use; no public distribution.

### What works
- **`npm run package`** (D-061):
  - Uses electron-builder 26.18.0 and produces `release/mac-arm64/Somi.app` and `release/Somi-0.1.0-arm64.dmg` (arm64).
  - Builds with `SOMI_EXCLUDE_ART=1` and uses a files allowlist, so no `src/`, tests, `somi_images/` or `images/` go in.
  - Info.plist gets `NSMicrophoneUsageDescription` and `NSAppleEventsUsageDescription` from `build/mac-info.plist`.
  - Hardened runtime with microphone and Apple Events entitlements.
- **Signing:**
  - The existing Apple Development certificate is found by hash on each build; no certificate name is in the repo. The signature is stable across rebuilds.
  - Not notarized. `docs/INSTALL.md` documents the one-time self-signed fallback ("Somi Local Signing") and the Gatekeeper first-open step.
- **Installed:** `/Applications/Somi.app`, with its data in `~/Library/Application Support/Somi`. It is separate from "Somi Dev", and no keys are copied.
- **Art at runtime** (D-062): `npm run install-art` puts the art in `~/Library/Application Support/Somi/character/`, served read-only on `somi-art://`. Without it, the plain portrait shows.
- **Setup checklist** (D-063):
  - Claude, ElevenLabs, Google, task sheet, doorbell, microphone, Messages. Each item shows live, demo or unconfigured and can be skipped.
  - It opens on the installed app's first run, and from Settings → Setup and data.
  - It says plainly that keys are entered once in the installed app.
- **Settings → Setup and data:**
  - Open setup checklist; Open Somi when I log in (installed app only, default off).
  - Disconnect Google; Remove Claude key; Remove ElevenLabs key.
  - Export diagnostics (sanitized zip).
  - Delete all Somi data… (native confirmation, then relaunch; external effects are not undone).
- **Docs:** `docs/INSTALL.md` and `docs/REGRESSION_CHECKLIST.md`.

### Checks actually executed
- `npm run typecheck`, `npm run lint`, `npm test` (433 pass), `npm run build`, and `npm run test:e2e` (8 pass, including the new setup-checklist test).
  - One full e2e run had a flake in the launch/relaunch test: "Target page, context or browser has been closed" while waiting for the resumed task.
  - That test then passed 3 of 3 alone, and the next full run passed 8 of 8. The cause is not known.
- `npm run package`: passed. Its built-in checks:
  - **Art:** 0 images inside `app.asar`, and 0 files in the bundle that hash-match `somi_images/`, `images/` or the processed copies. The only image is Electron's own `electron.icns`.
  - **Signature:** `codesign --verify --deep --strict` passes, flags `runtime`, signed by the chosen identity.
  - **Usage strings:** both present.
- **Secrets in the built app:**
  - I searched the extracted `app.asar` and the bundle's plists for real key shapes (`sk-ant-…`, `sk_…`, `AIza…`, `ya29.…`, private keys, `client_secret`), test strings (`TESTKEY`, `donotuse`, `SEEDED`, `FAKEsheet`) and the user's email. Found: none in Somi's code.
  - The only email matches were the placeholder `aaaa@gmail.com` in zod's bundled test files.
  - The code signature itself names the Apple Development certificate, which contains the Apple ID email. INSTALL.md says not to share the build.
- **Diagnostics:** `tests/unit/m7-distribution.test.ts` plants keys, tokens, an email, a phone number, a sheet ID, a transcript, an agent result and a title, then reads the zip back. None appear, and a mutation check without redaction fails the test. Art serving, data wipe and setup status are tested in the same file.
- **Installed app, driven with Playwright, demo mode:**
  - With a throwaway data folder: it launches (task runtime available from inside the asar); the setup checklist opens; a settings change survives quit and relaunch.
  - Runtime art: 20 images loaded over `somi-art://`, and a traversal URL was refused.
  - One real first launch (no override): it uses `~/Library/Application Support/Somi`, runs in demo mode, and has no Claude key (nothing copied from dev).
  - Gatekeeper: `spctl --assess` rejects the app (not notarized, as expected). The locally built app launched normally because it carries no quarantine flag.
- **Resources (installed app, Apple silicon, macOS 26.6, demo mode, all 9–10 Somi processes summed; CPU is % of one core from CPU-time deltas; memory is summed RSS, an overestimate because shared pages count once per process):**

  | Window | Avg CPU | Peak CPU (10 s or 2 s sample) | Memory (avg / max RSS) |
  | --- | --- | --- | --- |
  | Idle, 5 min, companion showing | 0.38% | 1.3% | 505 / 577 MB |
  | During the demo exam task, 30 s | 1.63% | 10.3% | 646 / 716 MB |

  - By process at idle: renderers 170 MB, main 140 MB, helpers 103 MB, task runtime 76 MB.
  - Playwright was attached during the measurement (CDP idle). This is the demo path, not live Claude or Google calls.
- **Dependencies:** electron-builder 26.18.0 was checked against the npm registry the same day. It is pinned exactly.

### Not verified (needs you, on this Mac)
- Restarting the Mac, and launch at login after a real log-out and log-in.
- The microphone and Messages prompts naming Somi in the installed app.
- Voice, Muse, Instinct and calendar live in the installed app after entering keys.
- The Keychain "Somi Safe Storage" prompt the first time the installed app stores a key.
- Export diagnostics and Delete all through the native dialogs. The logic is unit-tested, but I did not click through the save or confirm dialogs.
- Everything else in docs/REGRESSION_CHECKLIST.md.

### Limitations
- **Not notarized and arm64 only.** No auto-update, no custom icon.
- **"Delete all" leaves the shared "Somi Safe Storage" Keychain entry** (D-061).
- **The .dmg tool is downloaded** by electron-builder on the first build.
- **react/react-dom ship** in the asar unused: they are runtime `dependencies`, but the renderer bundle already contains them.

### Exact next action
1. Open `/Applications/Somi.app`, go through the setup checklist, and enter your keys.
2. Run `npm run install-art` and reopen Somi.
3. Work through `docs/REGRESSION_CHECKLIST.md` and tell me the results (no keys in chat).

M7 is the last milestone in IMPLEMENTATION_PLAN.md. What's left is the unverified items above, plus anything new you choose to scope. One example is posting a question on Ed and watching for a reply, which IMPLEMENTATION_PLAN.md (M5 note) records as not built. Another is Developer ID signing and notarization, if you ever distribute.

## Polish after M7 — 2026-12-03 (D-064)
- **Seori's board head:** the installed build used the crop for her old art with the new long-haired cutout (D-054), which zoomed in on her torso. The installed build uses D-054's crop, 200 / −50 / −30.
- **Done face:** Somi goes back to calm 10 s after a task finishes, even if you haven't opened it.
- **Opening apps and pages:** said once ("Opening Notes."). There's no "running now" line, no completion message, and no "The details are in chat." Failures and dry runs are still reported.
- **Checks:** `npm run typecheck`, `npm run lint`, `npm test` (439 pass; new tests in `callouts.test.ts` and `desktop-powers.test.ts`), `npm run build`, `npm run test:e2e` (8 pass), and `npm run package`. The rebuilt app is installed in /Applications.

## Spotify playlists — 2026-12-03 (D-065)
- **What works (with fakes):** "play my study mix", "open spotify and play …", or a pasted Spotify link.
  - Somi finds the playlist in your account (or a public one), opens the Spotify app if needed, starts the playlist, and checks that Spotify reports it is playing.
  - Several matches get a question. Failures (Automation denied, paused, not installed) are reported.
  - Settings → Spotify has the developer-app steps, Client ID entry, Connect, Disconnect and Remove Client ID.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test` (481 pass; new: `tests/unit/spotify.test.ts`, Spotify cases in `desktop-powers` and `ipc-boundary`), `npm run build`.
  - `npm run test:e2e` (8 pass; the truthful-live test now checks Settings → Spotify shows unconfigured and refuses a bad Client ID). A screenshot of the section was checked.
- **Not verified:** any live Spotify request, sign-in or playback. No developer app or Client ID exists yet, and live tests are yours to run (REGRESSION_CHECKLIST §8b).
- **Fix, same day:** the dashboard rejected the port-less redirect `http://127.0.0.1/callback` as "not secure". Somi now listens on a fixed port, and the redirect is `http://127.0.0.1:47823/callback`. If another app holds the port, Somi says so.
- **Next action:** create the Spotify developer app (Settings → Spotify lists the steps), paste the Client ID, Connect, and try "play <playlist>".

## iMessage doorbell by default — 2026-12-03 (D-066)
- **Why:** the installed app's doorbell was Manual, although Instinct's handle was set. That is why "check Gradescope" waited for you to send Instinct the message.
- **Now:** iMessage is the default. The first launch of the new build switches a saved Manual-with-handle to iMessage once. Without a handle, tasks fall back to the manual doorbell instead of refusing.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test` (new default and migration tests in `instinct-imessage.test.ts`), `npm run build`, `npm run test:e2e`.
  - The installed app was rebuilt.
- **Needs you:** the first automatic send from the installed app makes macOS ask whether Somi may control Messages. Choose Allow. The task that was already waiting still needs its manual send, or cancel it and ask again.

## E2E test copies no longer leak — 2026-12-03
- **Bug:** an e2e test that failed before `quit()` left its forced-demo Somi running. One from 11:33 stayed on the desktop next to the installed app, with a "Demo mode" banner that ignored the mode switch.
- **Fix:** `tests/e2e/app.test.ts` tracks every launched app and kills any still running after each test, pass or fail.
- **Checks:** a full `npm run test:e2e` (8 pass, 0 orphans). A deliberately failing test also left 0 orphans; that change was reverted. The stray instance and 23 leftover `somi-e2e-*` temp folders were removed.

## M8 — voice fixes, wake word, routing, routines (Parts 1–4 implemented; your hand tests pending)

### Part 1 — push-to-talk ends without the key release (2026-12-03, D-067)
- **What works:** recording ends on the release, a second press, 1.5 s of silence after speech, Esc or 60 s. Key repeat never toggles off. 8 s of no speech cancels.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`.
  - New tests in `tests/unit/vad.test.ts` and `tests/unit/voice-controller.test.ts`: a missed release ends on silence, a second press stops, key repeat (including a slow repeat setting) doesn't, and silence before speech lasts until the 8 s timeout.
  - A mutation check (no repeat guard) failed the key-repeat test.
- **Not yet verified (needs you, on this Mac):**
  - The live check: hold ⌥Space while Safari or VS Code has focus, speak, release, and see recording end within 2 s. I can't press keys or speak, so it hasn't been run.
  - Whether the default silence threshold suits your microphone and room.

### Part 2 — "Hey Somi" wake word (2026-12-03, D-068)
- **What works:** Settings → Voice → "Listen for 'Hey Somi'", off by default.
  - **Turning it on:** it explains once first, then asks for microphone permission when needed.
  - **Detection:** a local detector (sherpa-onnx keyword spotting, Apache-2.0 code and model) runs in its own utility process. It is fed by the companion window over a MessagePort, and nothing is sent or stored before the wake word.
  - **After a detection:** a chime, then the same capture as push-to-talk, recorded until you pause. The transcript goes through chat.
  - **Pauses:** the mic closes when Hidden, locked, asleep or off. The detector stops being fed while recording and while Somi speaks, plus 1 s.
  - **Settings and indicators:** debounce 3 s, low/medium/high sensitivity, a companion badge, a ● in the menu bar with "Turn off", and live CPU in Settings.
- **How to try:** in live mode with an ElevenLabs key, turn it on in Settings → Voice and say "Hey Somi, …". A fresh build with Part 2 is in `release/` (built by `npm run package`). /Applications/Somi.app doesn't have it until you reinstall (docs/INSTALL.md).
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test` (wake tests included), `npm run build`, `npm run test:e2e`, and `npm run package`. The package probe confirmed the signed app binary loads the detector addon.
  - `tests/unit/wake.test.ts` (13), with a fixture detector and the real controllers:
    - a detection starts the capture;
    - no ElevenLabs request before detection, then exactly one;
    - Hidden, lock, sleep and push-to-talk don't listen;
    - off releases the mic and stops the detector;
    - Somi's speech and the 1 s tail can't trigger it;
    - debounce;
    - detector failure;
    - a static no-network check of the detector;
    - the real model on macOS `say` audio (hits "Hey Somi", ignores "Hey Siri" and look-alikes).
  - Mutation check: removing the pause guard, the debounce, the speech tail, the companion-only permission or the reset-on-resume each failed tests.
  - The e2e test "Hey Somi (fake microphone)" covers the explanation, the real detection through Chromium's fake mic → worklet → port → detector → capture → chat, Hidden closing the mic, and off ending the detector process.
- **CPU (target < 5% of one core):**
  - in the app, with a fake mic and 30 s of Electron app metrics: the detector is 0.3%; the companion window is 1.6% on and 1.9% off;
  - standalone real-time harness: 3.6%.
- **Not yet verified (needs you, on this Mac):**
  - Real-voice detection from your normal seat, and false starts over normal use. Only synthetic `say` voices were tested.
  - The CPU readout in Settings with the real microphone.
  - The orange macOS mic dot going off when Hidden, when locked, and when turned off.
  - Lock/unlock and sleep/wake resuming (powerMonitor events; unit-tested only).
  - That a cloned-stream recording right after the chime keeps your first word. Words spoken before the chime aren't recorded.
- **Limitations:**
  - **English only**, with the phrase fixed to "Hey Somi". Changing it means re-tokenizing (resources/wake/README.md).
  - **The Peek view** (Compact/tucked) shows no badge; the menu-bar ● does.
  - **The mic closes while Hidden,** so "Hey Somi" doesn't work then. Push-to-talk does.
  - **If the companion's microphone fails to open after permission was granted,** the indicator still shows open. That errs toward showing the mic as open.

### Part 3 — deterministic routing (2026-12-03, D-069)
- **What works:**
  - **The table:** a routing table (Settings → Routing: add, change, remove, reset, and "try a request") decides a step's construct after the model plans, when exactly one construct matches. With no match or several, the model's choice stands. A construct you named always wins, and every disagreement is logged on the task.
  - **"Which agent?" replies:** rejected and re-planned once with "Route it yourself."; if the model still asks, Seori looks it up read-only.
  - **Steps:** up to 6 per turn. Same-construct requests merge into one numbered request, giving one row and one doorbell per construct.
- **How to try:** in live mode with a Claude key, say "catch me up on today's calendar and the news" (one Seori task), or add a phrase in Settings → Routing and use it.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test` (525), `npm run build`, `npm run test:e2e` (10, incl. the new routing-settings test).
  - `tests/unit/routing.test.ts` (15):
    - the table overrides the model;
    - ambiguous or unmatched text keeps the model's choice;
    - a user-named construct still wins;
    - desktop conversions both ways;
    - unknown capabilities aren't repaired;
    - merging (numbered, strongest effect);
    - the "which agent?" detector;
    - re-plan with "Route it yourself." and then the Seori fallback (2 calls max, redacted);
    - an edited table applies.
  - An engine test in `tests/integration/model-planner-flow.test.ts` checks the routing note in the activity log and two Seori asks producing one task.
  - Mutation check: removing the named-construct guard, the re-plan, the "exactly one" rule or the merge each failed tests.
  - Three older planner tests were updated: the step limit is now 6; a desktop case now uses matching user text; and the unknown-capability case exposed a real bug (routing "repaired" invalid steps), fixed in code.
- **Routing eval pass rate:** **not run yet.** It needs the real model and your key. Run `ANTHROPIC_API_KEY=… npm run eval:routing` in your terminal and record the result here. I only checked that it skips without a key and makes no call.
- **Not yet verified (needs you):** the eval above, and live routing in chat with real model plans.
- **Limitations:**
  - Matching is word-based (plain plurals only, no stemming: "scheduled" doesn't match "schedule").
  - A desktop action can be read from the words only for "open/play/incognito/private". A custom desktop phrase without one of those keeps the model's choice.
  - Also in this commit: the real-model wake-word test got a 30 s timeout (it timed out under the parallel suite once). `src/wake` is now typechecked.


### Part 4 — routines (2026-12-03, D-070)
- **What works:**
  - **Settings → Routines:** create, edit, delete, turn on/off, "Run now", and "Try a phrase". Each routine has a name, trigger phrases and up to 8 ordered steps: open an app, a page or a private window, play a Spotify playlist, or a read-only Sera/Seori look-up with a fixed instruction and an optional section label. Write steps can't be added.
  - **Approval:** saving shows each step's tier and approves exactly those steps (a hash of them). Editing a step drops the approval, and the routine then refuses to run until saved again. The window can't approve on its own: routines aren't patchable through `prefs:update`.
  - **Matching:** a message matching a trigger (normalized exact, or ≤ 2 typos for triggers of 3+ words, optional "Hey Somi" first) runs the steps with **no planner call**. This works typed, by push-to-talk, or after the wake word.
  - **Running:** a parent task with child tasks. Sera's requests share one row and Seori's share another (numbered, labelled sections), so each construct gets one doorbell. Desktop steps run right away.
  - **Replying:** children don't reply on their own. When all are done, one model call summarizes every result (each inside `<agent_result>`) and Somi replies once, with code-written ✓ evidence lines.
  - **Deadline** (10 min, configurable 5–60 in Settings): a partial reply names who's missing, then a follow-up with only the late answers. Rows and doorbells are never re-sent.
  - **Restart and cancel:** a restart resumes the run (no duplicate rows, doorbells or partial replies). Cancelling the routine cancels its unfinished children and lists what had already been sent.
  - **Examples:** both ship off and unapproved. "wake up daddy's home" uses placeholders (Liked Songs, VS Code, canvas.uw.edu, github.com), so put in your own. "update me on today": Sera covers Gradescope, Canvas and Ed; Seori covers today's calendar and the top news.
  - **Tasks view:** a child task says which routine it belongs to.
- **How to try:**
  - **Live mode:** Settings → Routines → Edit "Update me on today" → "Save and approve these steps" → tick On, then type or say "update me on today".
  - **Demo mode:** desktop steps run (dry run in tests), and Sera's and Seori's parts say they need live mode.
  - The installed /Applications/Somi.app doesn't have this until you rebuild and reinstall (docs/INSTALL.md).
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test` (552), `npm run build`.
  - `npm run test:e2e`: 11 tests, including the new routines Settings test (examples off and unapproved; create a routine in the UI; tiers shown; save approves; close-match preview; the trigger in chat runs with no planner; cancelling an edit keeps the approval). The first full run had the existing voice e2e test time out waiting for its listening line (window focus); it passed alone and the next full run passed 11/11.
  - `tests/unit/routines.test.ts` (12): exact, fuzzy and near-miss matching; disabled routines don't match; the schema refuses write steps and bad URLs; merging; tiers equal the planner's; the approval hash survives a rename but not a step edit, reorder or addition; the hash width is stable.
  - `tests/integration/routines.test.ts` (11), through the real engine with fake Google, Messages, model and desktop:
    - no planner call, plus one row and one doorbell per construct;
    - the summary waits for both rows (one call, two `<agent_result>` blocks, one reply);
    - the deadline's partial reply, no repeat across 14 h, and a follow-up with only the late answer;
    - restart without duplicate rows, doorbells or partials;
    - injected instructions create no tasks, steps, grants or opens, and their tags are neutralized;
    - cancel cascades;
    - an edited step needs re-approval;
    - a routine changed behind Settings is refused;
    - trigger clashes and write steps are refused;
    - demo mode;
    - a desktop-only routine stays silent after successful opens.
  - `tests/unit/ipc-boundary.test.ts`: routines smuggled into `prefs:update`, an approval sent by the window, an unknown command and a bad id are all rejected.
  - Mutation check: removing the approval check, child silence, the one-partial guard, the 3-word fuzzy rule, tag neutralization, the cancel cascade, the merge, the child→parent nudge, or approval dropping on edit each failed tests. The one-partial guard first got through, so the deadline test now idles 14 h.
  - Found and fixed while testing: the approval hash was sometimes longer than the 26 hex digits the schema expected, and a preference that fails validation is silently ignored on read, so the saved approval vanished. The hash is now a fixed 28 digits, and the runtime validates routines before writing them.
- **Not yet verified (needs you):**
  - A live run of "update me on today" with real Sera and Seori: the two rows, one iMessage plus one email, and the single summary reply's wording and accuracy.
  - The deadline with a real slow agent (try 5 minutes).
  - The wake-up routine with your own playlist and pages, actually opening on this Mac.
  - Saying a trigger by voice (push-to-talk and "Hey Somi, …"), and whether transcripts match your triggers closely enough.
- **Limitations:**
  - **Fuzzy matching is per character** (≤ 2 edits) on the whole message, so a trigger said inside a longer sentence doesn't run. That's deliberate, to avoid surprise runs.
  - **Partial replies:** only one partial reply per run; later answers come together in the follow-up when everyone has finished.
  - **Approval after "Ask before" changes:** a routine's approval covers its steps even under "Ask before: every agent task". Turning that on doesn't revoke saved routines.
  - **The examples' playlist and URLs are placeholders.**
- **Next steps:** your hand test of Parts 1–4 (PROGRESS "Not yet verified" lists and REGRESSION_CHECKLIST §2–2d). Stella only if that hand test passes.

### Fix — Sera's answer in the status column (2026-12-05, D-071)
- **Bug (your report):** a read-only Sera lookup stopped with "Row 60 has an unrecognized status …" and "Needs your OK", although Sera had answered. She had written the answer into the status column.
- **Now:**
  - Somi reads that as her answer: at once if `completed_at` is set, otherwise after it stays the same for a minute. Progress notes keep waiting, and swapped status/result columns are read the right way round. Connection tests stay strict.
  - The chat line says "Needs your OK" only for approvals.
  - The row tells Sera which column gets what.
  - Your two stopped tasks finish when you press "Check again" on the new build.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Not re-run: `npm run test:e2e` (only the chat label's text changed in the UI, and no e2e test asserts it).
  - New tests: `tests/integration/instinct-misplaced-answer.test.ts` (6) covers completed_at set, no completed_at, changing notes, a progress note left for 5 minutes, shifted columns, and recheck of an already-stopped task. `tests/unit/chat-timeline.test.ts` covers the label.
  - Mutation check: accepting free text at once, no progress guard, no shifted handling, non-strict connection tests, and an always-"OK" label each failed a test.
- **Not yet verified (needs you):** the next real Sera lookup finishing on its own, and whether the clearer rule stops her writing into status.
- **Follow-up duplicates:** fixed in D-072 (below).

### Fix — follow-ups no longer re-send a running request (2026-12-05, D-072)
- **Bug:** your follow-up messages about the open MATH 208 lookup were each planned as the same lookup again, which added two rows and two iMessages.
- **Now:**
  - A planned Sera/Seori request that repeats one still open for the same construct isn't sent. Somi says she's already on it, and "check again" sends a new one.
  - The planner is told what's running (titles and status only), so its reply fits.
- **Checks:**
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
  - New: `tests/unit/duplicates.test.ts` (the live MATH 208 wording, different numbers, "again" wording) and `tests/integration/duplicate-requests.test.ts` (5): the live follow-ups send nothing, the planner gets the note, the other construct isn't a repeat, "check again" sends, and different or finished requests go out.
  - Mutation check: no guard, ignoring "again", no number check, no planner note, and ignoring the construct each failed a test.
- **Not yet verified (needs you):** live follow-up chat with the real model.

### Settings navigation bar (2026-12-05, D-073)
- **What works:** Settings opens on a sticky bar of seven groups (General, Connections, Sera & Seori, Voice, Automation, Desktop, Data & privacy), and only the chosen group shows. Approvals now sit with Routing and Routines under Automation. The chosen group is remembered across tab switches, and the Agents tab's settings link opens Sera & Seori.
- **Checks:** `npm run typecheck`, `npm run lint`, `npm test` (567), `npm run build`, `npm run test:e2e` (11, updated to pick each group; asserts the seven groups, General first, sections hidden outside their group, and the group remembered). I looked at an e2e screenshot of the Sera & Seori group: the bar wraps to two rows at the default window width.
- **Not yet verified (needs you):** how it feels in the installed app at your window size.

## M9 — Focus guard: site limits, nagging and a blocking screen (2026-12-05, D-074)

### What works
- **Rules:** Settings → Focus (a new group in the bar) adds, toggles, edits and removes rules. Kinds: always, daily limit, schedule (days + times, past-midnight ranges), and a focus session. Sites are normalized ("https://www.YouTube.com/" → youtube.com) and can carry a path prefix. Stored in SQLite (migration 0008).
- **Asking Somi:** "block youtube.com", "30 minutes of reddit a day", "focus session for an hour on instagram" are planned as `desktop focus_rule` (AUTO). The reply's wording is written only after a dry run of the change, so it never promises something code refuses.
- **Focus sessions only tighten:** removing or turning off a rule, raising a limit, shortening a schedule, more snoozes and ending early are refused by code with the session's end time. The same check runs for Settings and for the planner.
- **Watching:** polls every 5 s only while a rule or session is on. It uses `lsappinfo` for the frontmost app and a fixed AppleScript for the tab (Chrome, Brave, Edge, Arc, Vivaldi). Idle, locked and asleep time isn't counted.
- **Escalation:** warn bubble 5 min before a limit, then a scold bubble plus a spoken line (at most every 10 min). 30 s later comes the blocking screen: a screen-saver-level window over the browser window, on all spaces including full screen. It has Close tab, 5 more minutes (2/day, configurable 0–5) and "I need it for school" (reason ≤ 200 chars, 15 min). It hides on an app or tab change and doesn't show while Somi is Hidden.
- **Lines:** 30 per stage with {site}/{minutes}/{deadline}, never the same twice in a row. Optional Claude lines (off by default) get the site's first label, minutes and deadline title only, with a 160-char/no-link check and a fallback. There's a weekly summary on Sunday from 18:00 (bubble + chat message).
- **Privacy:** activity says "Blocked <site>", private windows add none, diagnostics carry counts and permission states only, and Delete all removes rules and usage.

### How to try it
Install the new build (`release/Somi-0.1.0-arm64.dmg`, or `npm run dev`). Open Settings → Focus, add example.com with a 1-minute daily limit, and browse example.com in Chrome. Then follow REGRESSION_CHECKLIST §8c.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`: clean.
- `npm test`: 675 passed (49 files). New: `tests/unit/focus.test.ts` (63), `tests/unit/focus-monitor.test.ts` (14), `tests/integration/focus-guard.test.ts` (24), plus focus cases in `ipc-boundary` and `m7-distribution` (diagnostics leak nothing).
  - **What they cover:** site matching and normalization; DST-day local dates; schedules past midnight; the minute-grid "only tighter" check; instruction parsing; escalation timing (warn once, 30 s to block, re-entry within 60 s keeps the episode, re-entry later starts at stage 2); speech at most every 10 min; Hidden; idle; private (no activity); snooze cap; school reason; 30-day pruning; weekly summary once; fresh-line validation and fallback; and the planner precheck refusing a loosening during a session.
  - **Monitor (with a fake Mac):** no URL read for non-browsers; Automation denial with a 60 s retry; Close tab re-reads and refuses a changed tab; scripts are fixed with argv only.
- **Mutation check:** 17 hand mutations of the guard, matching, lock and monitor; each one failed at least one test.
- `npm run test:e2e`: run once during development (warned first): 10 of 12 passed. Two failures were fixed: a hard-coded routing-rule count (35 → table length) and a drag-timing flake that passed on rerun. The targeted rerun passed 3/3. **The full e2e suite was not re-run after those fixes.** The new e2e test adds a rule, refuses a bad site, starts a session, refuses removal, and checks polling stays off in the dry run.
- `npm run package`: signed build, Info.plist checks OK. The Apple Events usage text now names browsers.
- **Live, from the shell, against Chrome on this Mac:**
  - The read script returns URL, mode and bounds. A window on a display above the main one reported y = −1050, matching Electron's coordinates.
  - The close script returns "changed" for a different URL and closes the tab for the same URL.
  - In an incognito window the URL is readable, mode = incognito, and Close works.
  - CPU: about 49 ms per osascript read and about 5 ms per lsappinfo pair, so about 1% of a core at 5 s ticks.
- **Incident:** during these checks Chrome restarted once (about 23:58). An in-app run with a throwaway profile was underway at the time, and the cause is unclear (no crash report). Two example.com tabs that `open -a` had added to your window were closed by me. After that I stopped scripting your Chrome; the in-app checks below are left for you.

### Not yet verified (needs you; REGRESSION_CHECKLIST §8c)
- In the app: the bubbles, the spoken line, the blocking screen's placement over the Chrome window, and Close tab / 5 more minutes / school from the screen.
- A full-screen Chrome window (Chrome has no scripting for full screen, so this needs a hand test).
- Multiple displays in the app.
- The first-use Automation prompt and the denial message.
- Brave (same dictionary as Chrome, not run), Edge, Arc and Vivaldi (not installed).
- Fresh Claude lines and the weekly summary with real data.

### Limitations
- Firefox and Safari aren't supported. Other browsers pass unseen.
- Only sites with a rule are counted; there's no "top sites" view.
- Snoozes and school unlocks are kept in memory, so a restart during one ends it early (the day's count is stored).
- No strict mode (Somi closing the tab itself); recorded as a later option in D-074.

### Next action
Install the build and run REGRESSION_CHECKLIST §8c with example.com in Chrome; record the results here.

## M10 Part B — Bank viewing for Sera; money actions always ask (2026-12-05, D-075)

### What works
- **Bank reads:** "check my bank balance", "show my payments this month", "any deposits this week?" and "last month's statement" go to Sera as ordinary read-only lookups. No approval card under "important" or "never" ("every agent task" still asks).
  - Sera's row tells her never to write account, routing or card numbers, passwords or codes, only amounts, dates and merchants.
  - New routing words send bank requests to Sera.
- **Money actions always ask:** paying, transferring, sending money, Zelle/Venmo, wiring, withdrawing, buying, selling, trading, and opening or closing an account, in English or Spanish.
  - They stop at a card headed "Money action, always asks", with the amount and destination when stated. This holds even with "Run tasks without asking me" on.
  - A money command the model labelled as a read is caught and becomes an action that asks; questions about past payments stay reads.
  - Routines refuse money steps when saved, and refuse at run time any saved before this change.

### How to try it
`npm run dev` or the packaged build. Live mode with Sera set up: "what's my checking balance?". Then follow REGRESSION_CHECKLIST §2e, and cancel every money card.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`: clean. `npm test`: 737 passed (51 files). `npm run build`: OK. `npm run package`: signed, Info.plist checks OK.
- New tests:
  - `tests/unit/money.test.ts` (45): commands vs read phrasing, amounts and destinations, tiers in all three modes, relabelling, routing words (incl. "checking out" not routed), the row clause, routine refusal.
  - `tests/integration/money-guard.test.ts` (17), through the engine with fake model, sheet and Messages:
    - Bank reads: 4 phrases × 2 modes run with one row, one iMessage, no card.
    - "Every agent task" asks for a bank read.
    - "Pay my credit card bill" asks in all 3 modes with nothing written.
    - A mislabelled Zelle read asks; approving it writes exactly one row and one iMessage.
    - A policy grant or app-wide approval doesn't unlock a money action.
    - Read phrasing isn't caught.
    - Routine save is refused, and an old routine is refused at run time.
- **Mutation check:** 12 hand mutations (tier override, relabel, user-text check, planner grant, engine gate, never-ask bypass, grant source, global grant, routine run/save checks, row clause, detection); each failed a test. The first run had one survivor (an app-wide approval grant); I added a test for it.
- **Not run:** `npm run test:e2e` (the only UI changes are the card heading and the never-ask wording).
- **Not run by me:** the live check. It would send a real row to Sera and use the real model, and the standing rule is that I don't run live tests.

### Not yet verified (needs you)
- Live: "what's my checking balance?" goes to Sera with no approval, and her answer has no account numbers.
- Whether the real model plans bank reads as `instinct read` (it's told to; the routing table backs it up).

### Limitations
- Detection is by words. A money action phrased without any money word ("handle my rent on the landlord portal") isn't caught, unless the user's own message used one.
- Over-asking: any Sera/Seori change that mentions money asks even under "never", e.g. a calendar event called "Pay rent".
- Routing words only apply if you haven't saved custom routing rules (otherwise use Reset to defaults).

## M10 Part A — Sticky reply language (2026-12-05, D-076)

### What works
- **Following you:** Somi replies, in text and speech, in the language you last spoke or typed clearly, and keeps it. "ok", names, links and emoji don't change it.
  - **Spoken:** switches when ElevenLabs is at least 80% sure.
  - **Typed:** switches when the model reads a clear, different language.
  - **Lock:** "Always reply in" overrides both.
- **Settings → Voice → Reply language:** shows "Replying in: … (auto)", Reset to English, and Always reply in. The language survives a restart.
- **Stays English:** Sera's and Seori's rows (each ends "Reply in English."), status lines, cards, routing words and routine triggers.
- **Uses it too:** result phrasing, routine summaries and Claude-written focus lines.
- **Speech:** uses a speech model that speaks the language. If none does, the reply is shown as text, and Somi says so once per language.

### How to try it
Install the new build, then follow REGRESSION_CHECKLIST §2a: a Spanish request by push-to-talk, then "ok", then a full English sentence.

### Checks actually executed (macOS 26.6, arm64)
- `npm run typecheck`, `npm run lint`: clean. `npm test`: 754 passed (53 files). `npm run build`: OK. `npm run package`: signed, Info.plist checks OK.
- New tests:
  - `tests/unit/reply-language.test.ts` (11): voice at 0.9 switches and at 0.6 stays; "unclear" and junk stay; fr-CA → fr; the lock wins; ISO 639-3 codes are normalized; prompts carry the fixed sentence and no language value; phrase, summary and focus-line requests carry the tag; rows say "Reply in English."; speech model choice; transcript matching (edited = typed, used once); text-only once per language; the preview stays on your model.
  - `tests/integration/reply-language.test.ts` (6), through the engine with a fake model: typed "ok" and a URL stay; French switches and the next turn is tagged French; the lock is sent as fixed; Spanish voice 0.9 → Spanish, then "ok" at 0.55 stays, then English at 0.97 switches back; voice 0.6 stays English even when the model says Spanish; the language survives a restart; Sera's row stays English during a Spanish chat.
  - Provider test: Scribe's `language_code`/`language_probability` are read, and no `language_code` is sent.
- **Mutation check:** 17 hand mutations; 16 failed a test. The survivor removes the explicit "unclear" check, which is equivalent: "unclear" already fails the language-code check.
- **Not run:** `npm run test:e2e` (it opens demo windows; the only UI change is the Reply language field).
- **Not run by me:** the live voice check (your rule: no live tests by me; it also needs your voice).

### Not yet verified (needs you)
- Live: a Spanish request by voice, then "ok" (stays Spanish), then a full English sentence (switches back).
- Which code format Scribe actually returns ("es" or "spa"); both are handled.
- How your cloned voice sounds speaking Spanish on Eleven v4 Turbo.

### Limitations
- Detection for typed text is the model's call; a short mixed message may be read as "unclear" and not switch.
- Code-written lines stay English, even in a Spanish chat.
- A reply already queued for speech when the language changes is voiced with the new language's model.
