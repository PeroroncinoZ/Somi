# Project Somi — Decision Record

Material engineering choices and deviations from SOMI_DESIGN.md proposed defaults. Newest last.

## D-001 — Handoff files moved to the repository root (2026-11-28)
The handoff package arrived in `Somi_Handoff/`. Per README.md ("extract these five files into the repository root"), they were moved to the root so AGENTS.md/CLAUDE.md are top level. No content was changed.

## D-002 — Toolchain versions (2026-11-28)
- Electron 45.5.0 (bundled Node 24.22), electron-vite 6, Vite 8, React 19, zod 4, Vitest 5, ESLint 10.
- **TypeScript 6.0.3, not 7.x**: typescript-eslint 8.74 supports `<6.1`. Upgrade both together later.
- **Node ≥ 24 required** (`engines`, `.nvmrc`). Tests run on the system Node (verified on Node 26.12) and need built-in `node:sqlite`.
- Electron 45's npm package no longer downloads its binary in its own install script; it ships an `install-electron` bin. The root `postinstall` runs it so `npm ci` gives a runnable app. Verified with a clean `rm -rf node_modules && npm ci`.

## D-003 — SQLite via built-in `node:sqlite` instead of better-sqlite3 (2026-11-28)
The design calls out the Electron/native SQLite ABI risk. `node:sqlite` (SQLite 3.54.1) is available both in Electron 45's utility process and in the system Node used by tests, so there is no native module, no `electron-rebuild`, and one code path for tests and the app. Trade-off: the API is newer than better-sqlite3's; if it becomes limiting, swap behind `src/storage/database.ts`.

## D-004 — Task runtime in an Electron `utilityProcess` (2026-11-28)
The runtime (`src/runtime/worker.ts`) runs as a Node utility process forked by main. It is the only database writer. Main ⇄ runtime messages are zod-validated on both ends (`src/shared/runtime-protocol.ts`). Desktop actions requested by the runtime are executed by main's allowlisted executor, which revalidates input. If the runtime exits unexpectedly, main reports it and restarts it up to 3 times.

## D-005 — Single-instance and scheduling ownership (2026-11-28)
Single runtime ownership is enforced with Electron's single-instance lock, which is keyed to the data directory, so isolated test data dirs can run in parallel. Due work is selected from SQLite (earliest unfinished step per active task with `run_after <= now`), one step at a time. A lease column was not added because only one runtime can open a given data dir. Revisit if a second process ever writes the DB.

## D-006 — Demo pacing and a simulated reply wait (2026-11-28)
The deterministic demo exam task has five steps: source search, simulated instructor-reply wait (`waiting_external` with a persisted watch and next-check time), extraction, preview, and simulated calendar create. Step delays (1.5 s; 8 s reply wait) exist so the visible states correspond to real persisted state. They are planner constants, not animation timers, and tests use a manual clock.

## D-007 — Demo calendar has persisted simulated provider state (2026-11-28)
`demo_calendar_events` stores the simulated provider's events. The external ID is derived from the operation's idempotency key, mirroring Google's client-supplied event IDs. This lets crash-after-success reconciliation be tested end to end without any real provider. Demo receipts carry `mode: "demo"` and no URL, and the UI labels them "DEMO RECEIPT · SIMULATED".

## D-008 — Desktop tools in demo mode (2026-11-28)
"Open <url>" and "Open <app>" are local desktop actions that the user explicitly typed. They remain available in demo mode because they make no provider requests and write to no account. URLs must be plain http(s) with no embedded credentials. Apps come from a fixed table (`src/shared/desktop.ts`) filtered by a config allowlist and are launched with `execFile('/usr/bin/open', ['-b', bundleId])`; no shell is involved. `SOMI_DESKTOP_DRY_RUN=1` (or `desktop.dryRun` in config) records without launching; automated tests use it.

## D-009 — Data directories (2026-11-28)
Packaged app: Electron `userData` (`~/Library/Application Support/Somi`). Unpackaged (`npm run dev` / `npm run demo`): `~/Library/Application Support/Somi Dev`. `SOMI_DATA_DIR` overrides both and is what automated tests use (temporary directories). The override is applied with `app.setPath('userData', …)` before anything else, so Chromium caches are isolated too.

## D-010 — Live mode is not selectable in M1 (2026-11-28)
Config accepts `mode: "live"` for forward compatibility, but M1 coerces it to demo with a visible warning, because no live adapter exists. Live mode arrives with M2.

## D-011 — macOS shortcut conflicts with other apps are not detectable (2026-11-28)
Observed on macOS 26.6 / Electron 45.5: when another process already holds an accelerator, `globalShortcut.register()` in a second process still returns `true`. Only a same-process duplicate (or a system-reserved key) returns `false`. Somi therefore reports registration failure whenever Electron reports it, but cannot warn about a conflict with another app. Settings says which shortcut is active so the user can change it if it doesn't respond. The e2e test exercises the real failure path through an unpackaged-only env hook, `SOMI_E2E_OCCUPY_SHORTCUT`, which registers the accelerator in-process first. Packaged builds ignore it.

## D-012 — Renderer bundle includes zod (2026-11-28)
The renderer revalidates the state it receives from main with the same shared schemas, so zod is bundled (~780 kB unminified JS total). That is acceptable for a local Electron renderer. Revisit only if startup time becomes a measured problem.

## D-013 — Muse via email + Google Sheet, not an API (2026-11-28)
The user verified that Muse acts on email from their verified address against a row in a shared Google Sheet, and replies. Somi implements exactly that route (SOMI_DESIGN.md §4a). No Muse API key, endpoint guessing, or browser automation is used. Muse remains `unsupported` as a direct API; the bridge shows as its own connection.

## D-014 — Credentials in main via Electron safeStorage (2026-11-28)
Google tokens and the imported OAuth client JSON are encrypted with `safeStorage`, whose key is held in the macOS Keychain, and written as 0600 files under `<data dir>/secrets/`. If encryption is unavailable, Somi refuses to store credentials; there is no plaintext fallback. Chosen over the archived `keytar` native module, which would bring back native ABI rebuilds (D-003). The client JSON is picked through a main-process file dialog, so its contents never reach the renderer or chat.

## D-015 — Google calls happen in main; the runtime stays network-free (2026-11-28)
The runtime asks main for one of five validated operations: `status`, `sheets.meta`, `sheets.get`, `sheets.append`, `gmail.send` (`src/shared/muse.ts` GoogleOp). Main attaches the token and returns a classified result. Writes treat timeout, network, and 5xx results as *uncertain* (`UncertainOutcomeError`), and the effect journal reconciles before any retry. The runtime's demo network guard stays installed in every mode.

## D-016 — Least-privilege scopes (2026-11-28)
`openid email spreadsheets gmail.send`. `drive.file` was rejected because it only reaches files created or opened by the app through the Picker, and the user's sheet already exists. Gmail read scopes were avoided (restricted), with the consequence that an uncertain send must be resolved by the user.

## D-017 — Live mode is a saved preference applied at launch (2026-11-28)
Settings → Mode stores `liveMode`. The runtime reads it at start, `SOMI_FORCE_DEMO=1` (`npm run demo`) overrides it, and changing it shows "Relaunch to apply". The config file can no longer enable live mode. Demo tasks still run in live mode and stay labeled DEMO. Renderer network access is blocked in both modes.

## D-018 — Engine additions reused by later milestones (2026-11-28)
- Tasks carry an `inputRequest` (code, message, offered choices). `engine.resolve()` accepts only an offered choice: approve, confirm_done, retry, recheck, or cancel.
- Retry limits count *consecutive* failures (`steps.consecutive_failures`), not total attempts, so a long-running watch is not failed by one transient error.
- A step that runs out of retries while its effect is unknown goes to `waiting_user` ("review") instead of `failed`.
- `effects.output_json` stores the step output, so a confirmed effect replays exactly after a restart.
- `CapabilityAdapter.reconcile` now receives the job.

## D-019 — Instinct reuses the Muse bridge: one sheet, `assigned_to` (2026-12-01)
Adopts the review's [Proposed] T3 default (docs/SOMI_DESIGN_REVIEWED.md): one sheet with the existing `assigned_to` column, and "Instinct bridge = the same code with a different `assigned_to`". `MuseScope` gained `agent: 'muse' | 'instinct'` (default `muse`, so stored tasks still load). Instinct scopes carry no email addresses. Polling rejects a row whose assignee is not the dispatched agent. No forked adapter and no abstraction for other agents.

## D-020 — Manual doorbell for Instinct first (2026-12-01)
Adopts the review's [Proposed] D4 default: "Manual Copy first; then iMessage from your Mac". Email was ruled out ([Verified-user]: Instinct has no inbox; it uses the user's Gmail). The doorbell is a local engine step, `bridge.manual_wake`: it shows the exact wake message and waits for "I sent it", which records the time and starts polling. It is not an external effect, so it creates no receipt; the activity log records `manual_wake: sent`. Expiry counts from that time. Somi never repeats it.

## D-021 — Instinct rules live in the row; Duo waits surface as needs_input (2026-12-01)
Instinct gets no email, so its row instruction carries the rules: pending-only, set `in_progress` on start (so a second wake does nothing), this row only, Duo → `needs_input` "waiting for Duo", no secrets, and a finish protocol. Adopts the review's [Proposed] T5.2. **Deviation:** the review says Somi "keeps polling" while showing the Duo notice. Somi instead pauses at `waiting_user` with "I approved Duo — keep checking", which reuses the existing acknowledge-and-resume flow without engine changes. The Duo message never echoes the row's text, so a code wrongly written there is not displayed or stored by Somi.

## D-022 — Connection test before real tasks, per agent (2026-12-01)
Adopts the review's [Proposed] T2 item: give every agent the same `SOMI-ACK-…` check. "Test Instinct connection" uses the Muse test protocol without the email reply line.

## D-023 — Capability IDs and preference key stay `muse.*` (2026-12-01)
Instinct steps reuse `muse.approve_dispatch`, `muse.create_row`, and `muse.await_result`, and the shared sheet settings stay under the `muse` preference. Renaming would break stored tasks and preferences for no user-visible gain. Step titles, owners, the connection label, and messages name the agent.

## D-024 — Instinct connection mode (2026-12-01)
"Instinct (manual message + Google Sheet)" is `unconfigured` in demo mode or without a sheet, otherwise `live`. The reason states that waking is manual, the Sheet half was verified by the user's hand test, and automatic waking and email intake are unverified and unused. It replaces the static `unsupported` Instinct entry. A direct Instinct API remains unsupported.

## D-025 — Instinct row asks for a fresh check and its time (2026-12-01)
In the first real Instinct task (read-only Gradescope due dates), the result said "Verified live on Gradescope … 4:19 PM". The task was created at 4:51 PM, and Instinct finished 10 s after the user sent the wake message. Instinct most likely reused an earlier check. The row rules now say: check the live site now, don't reuse earlier results, and include the check time in result. Somi still can't verify freshness or accuracy. A result is validated for form only and shown as untrusted text, so the user spot-checks time-sensitive answers. Parsing the check time to flag stale results was rejected for now, because the result is free text.

## D-026 — Calendar events go through Muse, not the Calendar API (2026-12-01, user decision)
The user decided D2 in docs/SOMI_DESIGN_REVIEWED.md: Muse creates calendar events through the Muse bridge (email + Sheet), as in the original design. The review recommended Somi calling the Google Calendar API directly; that is not used. The T4 guards apply when the calendar step is built: `task_id` in the event description, search before creating, and the event link required in `result`. Somi cannot independently verify the event without Calendar read access. This changes the M3 plan (Google Calendar integration) and must be reconciled in IMPLEMENTATION_PLAN.md before M3 starts.

## D-027 — Missing end time is left out (2026-12-01, user decision)
The user decided D5: when an exam's end time is not announced, Somi sends no end time and invents none, and the event description says "End time not announced". Any duration Muse fills in is Muse's default, not Somi's.

## D-028 — iMessage doorbell: definite vs uncertain send outcomes (2026-12-02)
The fixed AppleScript separates prechecks from the `send` line. Errors raised before `send` mean nothing was sent: Automation denied (−1743), no enabled or connected iMessage account (9001/9002), or a participant that can't be resolved (9003). These fall back to the manual doorbell, and the effect stays `prepared`. Everything else is uncertain and goes through the effect journal's review: an error at `send`, a non-zero exit with any other code, a 0 exit without the `SOMI_SENT` marker, a 90 s timeout, or no answer from main within 150 s. Somi has no read access to Messages, so reconciliation always returns `unknown` and the user decides.

## D-029 — Dry-run and demo fall back to manual instead of faking a send (2026-12-02)
With `SOMI_DESKTOP_DRY_RUN` (or config `dryRun`), main returns `dry_run` without running osascript. The task drops into the manual doorbell with that reason rather than recording a simulated send, so no success appears without an actual adapter result. In demo mode the runtime holds a Messages bridge that refuses everything, and Instinct tasks can't be planned anyway.

## D-030 — The automatic doorbell is opt-in and frozen per task (2026-12-02)
The new preference `instinct: { doorbell: 'manual' | 'imessage', handle }` defaults to manual, so stored data needs no migration. At planning time the handle goes into the scope as `imessageTo`, and the approval's resource scope includes it. If the doorbell setting or handle changes before the send, the send is blocked as `config_changed`. Choosing "Copy and send manually" after an uncertain send records `user_switched_to_manual` on the effect and reuses the manual-wake step logic (`TaskEngine.manualWake`).

## D-031 — 90 s send timeout (2026-12-02)
macOS shows the Automation prompt on the first Apple event and osascript blocks until the user answers. A 90 s timeout gives the user time to read the prompt. If it expires, the outcome is uncertain, never a silent resend.

## D-032 — Send script skips unreadable Messages accounts (2026-12-02, live finding)
On the user's Mac, Messages lists 6 accounts, and 3 of them fail property reads with −10000 ("AppleEvent handler failed"). The original account loop aborted on the first such account, and the catch-all reported it as an unknown handle. The loop now wraps each account read in `try` and skips failures (rethrowing −1743). The participant lookup has its own `try` (9003). Any other precheck error is 9004 (`unavailable`, still definitely not sent). The user sees Messages' error text (bounded to 200 characters). `1st account whose service type = iMessage` also worked in the probe, but the per-account `try` keeps the `enabled` check and tolerates future odd accounts.

## D-033 — Instinct must ask in the row, not in chat; no fresh-check rule for connection tests (2026-12-02, live finding)
In the second automatic-doorbell test, Instinct received Somi's iMessage but replied in chat, asking whether to follow rule 5 ("check the live site now", from D-025). A connection test has no site to check. Somi never reads chat, so the row stayed `pending`. Changes:
- Rule 5 now applies only to real tasks (`kind = general`) and is worded "If the task needs information from a website…".
- A new row rule: "Somi reads only this row, never chat replies. If anything is unclear, do not ask in chat: set status to needs_input and write your question in result."
- The wake message (manual and iMessage) ends with the same reminder. `WAKE_MESSAGE_PATTERN` was updated to match; it is still a fixed template with only the task ID and row link varying.
Somi still can't see chat replies. If Instinct asks in chat anyway, the row stays `pending` until it acts or the task expires (24 h). Nothing is resent.

