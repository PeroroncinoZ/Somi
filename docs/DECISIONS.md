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


## D-034 — Companion and UI pass: direction B, local-only character art (2026-12-01, user decision)
The user chose direction B: an angular face card on the desktop plus a separate cut-in banner for callouts. The other options were a portrait with a speech bubble only (A) and a full-body companion (C). C was rejected because it has one fixed pose for every state and needs a tall window that blocks clicks on the desktop behind its transparent areas.
- **Palette deviation from SOMI_DESIGN.md §5.** The palette changes from cyan and amber on dark to the art's colors: near-black base, pastel blue, pink, and purple outlines, with angular clip-path shapes. Amber is now used **only** for DEMO labels. "Needs you" is pink, UNTRUSTED text has purple hatching, and failures are magenta, so the three can't be confused.
- **Expressions** (`src/shared/expression.ts`) come only from the runtime's character state, the active tasks, and the success notices the user hasn't seen yet. Mapping: idle → face-calm; planning → face-look; working → face-look, or face-many only when 2+ distinct workers are active; waiting → face-aside; needs-input → face-wide; error → capri-face in a magenta frame (no error art exists); done → face-smug. Speaking and listening are mapped (intro-mouth1, face-look) but never occur until voice (M6). The done face isn't a timer: it lasts until the chat window comes forward or that task is opened.
- **Seori/Sera surfacing.** A construct tag (Seori = Muse, pink; Sera = Instinct, purple) appears on the face card while a task whose *current step* belongs to that agent is active. Paused and finished tasks don't surface. The construct is read from the step's owner label; a unit test keeps that in sync with `src/agents/workers.ts`, because the renderer can't import it.
- **The art is third-party** (an existing character from someone else's show). The originals stay in `somi_images/` (gitignored, never modified). `npm run art:copy` writes macOS `sips`-downscaled copies of only the 18 used images to `src/renderer/src/assets/character/` (gitignored, about 4.5 MB). The renderer loads them with `import.meta.glob`. When the folder is absent the map is empty and the original vector portrait is used everywhere; callouts show the vector face too.
- **Packaging rule.** Building with `SOMI_EXCLUDE_ART=1` swaps `art-files.ts` for an empty module, so no art is bundled (verified: 0 image files in `out/renderer/assets`). There is no packaging step yet. Any future packaged or shared build **must** set this flag. A plain `npm run build` on a machine that has the art folder includes the art in `out/`, which is gitignored and local only.
- **Greeting.** On launch the companion plays grab → smear → wave1–3 → happy once, at 150 ms per frame, holding the last frame for 700 ms. It is skipped under Reduced Motion, in Compact mode, and when any frame is missing.

## D-035 — Callouts: transition-based, a non-focusable window, and chat notices for the keyboard (2026-12-01)
- `CalloutController` (`src/main/callouts.ts`) compares consecutive runtime snapshots. Events: → succeeded (done), → failed, and → waiting_user (needs-you, or duo when the input code is `duo_wait`). A new input code on the same task is a new event. The first snapshot after launch is only a baseline, so nothing from before launch is re-announced. Because detection is per transition, republished snapshots never repeat a callout.
- Banner art: done → cutin-grin, needs-you → cutin-eyes, duo → cutin-look, failed → capri-face, and 2+ events in one snapshot → a single cutin-many banner. cutin-laugh and face-laugh aren't used.
- The banner is its own `BrowserWindow`: `focusable: false`, `showInactive`, floating, visible on all Spaces including full-screen ones, and placed beside the companion on the companion's display (it flips to the right side when there's no room on the left). It hides after 8 s; that timer only hides the banner and never stands in for work. Clicking it calls the validated `task:open` IPC, which opens chat on Tasks and highlights the task. Hidden mode never shows it.
- The same events appear as notices in the chat window, newest first, up to 3 shown and 5 kept. Each has an Open task button and a dismiss button, because a non-focusable window can't be reached from the keyboard. Notices and unseen successes are session-only main-process state, exposed in `ShellState` and not persisted.
- Two new IPC channels, both strict zod schemas: `task:open { taskId }` and `callout:dismiss { id | null }`. Renderer security is unchanged.

## D-036 — Free-standing character by default; Box is optional; Compact peeks; tuck while you work (2026-12-01, user feedback)
User feedback on the first pass: the companion couldn't be dragged, the resting face was upside down (face-calm), the box felt static, and there was no Reduce Motion control. Partly supersedes D-034.
- **Look.** Settings → Character → Look offers **Character** (default) or **Box**. Character is the transparent full-body cutout (`capri-cutout`, copied at 900 px) standing on the desktop with no frame. The user picked "poses + motion": standing states differ by motion and glow (idle float, planning lean, working bob, waiting sway, error shake and slump). Big moments switch to the transparent reach pose: needs-you → intro-grab with hops, done → wave1–3 then hold intro-happy, speaking → mouth1–3 (still unreachable before M6). A missing reach frame falls back to standing; no art at all falls back to the vector portrait. Box keeps the face card with face-calm removed: idle → capri-face, needs-input → cutin-eyes (square crop), error → face-wide. The failed callout also uses face-wide.
- **Compact = peek.** Only the head shows, leaning in from the nearest left or right screen edge (a 120×150 window flush with the edge). Dragging snaps it back to the nearest edge, on whichever display it's dropped. Returning to Companion restores the previous position.
- **Tuck while you work.** The user's request was that when they've been working for a long time, Somi hides at the screen edge. `TuckTracker` (`src/main/tuck.ts`) uses `powerMonitor.getSystemIdleTime()`, checked every 30 s and on each snapshot. After N minutes of continuous use, meaning never idle for 2 minutes or more, Somi tucks into the peek. Setting: Never / 20 / 45 (default) / 90. It comes back out on a 2-minute break, when a task needs the user, on any callout event, or when the user clicks it. It never tucks while something needs the user. This reads real OS idle time; it is not a decorative timer and makes no model calls.
- **Dragging.** The old 10 px `-webkit-app-region` handle was replaced. The renderer sends pointer screen coordinates over the validated `companion:drag` IPC (start/move/end, integer coordinates within ±100000), and main moves the window by the pointer delta. A press that moves less than 4 px counts as a click: it opens chat, or brings Somi back out when tucked. Keyboard Enter/Space still clicks.
- **Click-through.** The Character window is 260×360, mostly transparent. It ignores mouse events (`setIgnoreMouseEvents(true, { forward: true })`) except while the pointer is over the figure, which is reported by `companion:hit`. This is the figure's bounding box, not pixel-exact.
- **Reduce Motion setting.** `reduceMotion` is a saved preference, placed at the top of Settings. Effective Reduce Motion is the setting **or** macOS Reduce Motion. When on, every window gets `html[data-motion=reduced]`, which turns off all CSS animation, and the pose keeps a single still frame. The greeting is decided after state loads, so the setting is known before it plays.
- **Callout load race fixed.** The banner payload was pushed on `did-finish-load` and could arrive before React subscribed, leaving a visible but empty banner (seen in e2e). The banner is now part of app state (`shell.callout`, with `seq` per show) and the callout window renders from state. The push channel was removed.

## D-037 — Puppet rig and idle life for the standing character; pink-background art only (2026-12-01, user feedback)
Feedback: in Companion mode Somi "just looks like a floating PNG": less bobbing, more animation, artistic liberty allowed. Also: every framed picture should have a pink background.
- **Puppet rig** (`src/renderer/src/character/Rig.tsx`). The standing figure is three copies of `capri-cutout`, each clip-pathed to one part (body, extended arm, head), stacked so the head pivots at the neck (52%, 28.5%) and the arm at the shoulder (44%, 34%). Polygons were measured on a percentage grid. Extreme poses (head ±10°, arm +64°/−12°) were screenshot-checked for seams; only a hairline shows at the shoulder at the top of the wave. The image isn't modified; it's the same file clipped three ways.
- **Always on, while motion is allowed:** breathing (a slight vertical scale), blinking (dark lids over the eyes every 2.2–6.5 s), and a head turn toward the pointer when it's within 900 px (idle, waiting, listening). For the head turn, main sends the companion window only the pointer's offset, every 120 ms, while the free-standing character is visible. That position is used for nothing else and never leaves the machine.
- **Per state (rig acting, much less whole-body bobbing):** idle drifts gently; planning tilts the head with the arm raised in a "hmm"; working nods with the arm keeping time and the eyes pulsing; waiting droops; error glitches with magenta shards, then slumps; listening tilts.
- **Idle actions**, one at a time every 6–14 s, never the same twice in a row: look around, wave, construct glitch (RGB split plus shards), squash-and-stretch hop, stretch, and spark burst. They run **only in the idle state**, so they never suggest that work is happening, and never under Reduce Motion. This is an intended exception to "no decorative timers": it is idle character life, not fake progress.
- **Pink backgrounds.** The close-ups whose face fills the whole frame (face-many, cutin-many, cutin-eyes, cutin-grin) read blue, so they are no longer used or copied (`BLUE_FILLED`, enforced by a unit test). Box: idle capri-face, planning face-look, working with 2+ agents face-laugh, waiting face-aside, needs-input cutin-look, error face-wide, done face-smug. Callouts: done cutin-laugh, needs-you cutin-look, Duo face-aside, failed face-wide, several events face-laugh.

## D-038 — Hover-only status label; double-click leaps to the edge (2026-12-01, user request)
- **Status label.** The label under the companion (state plus DEMO) is hidden until the pointer is within 70 px of the companion window. It fades in and out and is instant under Reduce Motion. It reuses the pointer-offset feed from D-037, which now also runs for the Box look; it still stops while peeking. Chat keeps the persistent "Demo mode" indicator.
- **Double-click → Compact with a jump.** Somi crouches (150 ms) and launches into a leaning, arm-up pose. Main then flies the companion window along a 110 px parabolic arc (`jumpPoint`, 460 ms, about 60 fps `setPosition`) to the nearest edge, then switches to Compact (saved like any display-mode change). The peek lands from the edge with a small overshoot. Returning to Companion goes back to where the jump started. Under Reduce Motion there's no crouch, flight, or landing: it switches straight to the peek.
- **Double-click the peek** jumps back out to Companion, or brings Somi back when it tucked itself away. This was my addition, for symmetry.
- **Single click vs double click.** A single click now waits 260 ms to rule out a second click before opening chat (`makeClickSorter`). Keyboard Enter/Space still opens chat immediately.

## D-039 — Motion modelled on the user's reference clip: dash to the edge, jointed arm, red/green glitch (2026-12-01, user request)
The user supplied a screen recording (kept in gitignored `somi_images/video_references/`, reference only, never shipped). Frames were extracted locally with a small AVFoundation script and studied. What was taken from it:
- **The dash (clip around 60.0–60.6 s).** The construct collapses into tall red streaks and thin red speed lines with a sliver of green, vanishes, and reappears at the destination with a green flash (around 61.8 s). In Somi, a double-click now dashes instead of jumping:
  1. A 160 ms two-frame wind-up: lean away, red/green split, green eyes.
  2. Main stretches the companion window across to the peek spot (`dashSpan`) for 380 ms, ignoring mouse events. The renderer smears the figure sideways into red afterimages and races 9 streak bars to the edge, then retracts them.
  3. Compact: the peek glitches in from the inner side with a red streak tail and a green flash.

  Returning (double-click the peek) glitches the figure back in. Under Reduce Motion it is an instant switch.
- **The hand (around 62.4–63.4 s).** A clawed hand beside the face, snapping between held poses, bending at the elbow and wrist. The arm is now three nested segments (upper arm, forearm, hand) cut across the limb at the measured shoulder (45/33.3), elbow (31/37.6) and wrist (20.5/41.8). The arm draws above the head.
  - **Wave**, rewritten: the shoulder raises, the forearm swings at the elbow, and the hand flicks at the wrist. Poses snap at about 10 fps (`steps()`), as in the clip, with a red/green afterimage on the swing.
  - **New "claw" idle action**: hand up beside the face, snapping between three held poses, head turned toward it, green eye glow.
- **Glitch timing (around 15.7–16.5 s, 65–66 s).** Red shapes blink on alternate frames, and green slashes cut through. The glitch idle action and the error state are now red-dominant with a little green, and blink speed-streak bars. **New "flicker" idle action**: a stepped sideways glitch-step and back, with red streaks blinking.
- The rest of the design is unchanged: idle actions run only in the idle state and never under Reduce Motion.

## D-040 — Motion effects in Somi's colours (2026-12-01, user request)
The streaks, glitch splits, afterimages, wind-up, dash, and arrival effects modelled on the reference clip (D-039) used the clip's red and green. They now use Somi's palette through three tokens: `--fx-main` hot pink (255 92 180), the lead colour, taken from the body; `--fx-alt` pastel blue (120 210 255), the accent, taken from the hair; and `--fx-pale` (#ffe0f1). The eye glow in the wind-up and claw is blue, and the peek arrival flash is blue. The timing and shapes from the clip are unchanged. Error states keep their magenta shards, so a failure still looks different from an idle glitch.

## D-041 — Somi's model: Claude Haiku 5.5, brokered by main (2026-12-02, user decision D1)
- **Model:** the user chose Claude Haiku 5.5 (`claude-haiku-5-5`) for its low cost. It's defined once (`src/shared/model.ts`), with no picker.
- **SDK:** official `@anthropic-ai/sdk` 1.16.0; there are no shims or raw fetch.
- **Request shape, verified against the official docs:**
  - effort is set explicitly through `output_config.effort`: `medium` for planning, `low` for phrasing
  - no `thinking` parameter (adaptive is the default; a thinking budget is rejected)
  - no temperature, top_p or top_k, and no assistant prefill
  - structured plans come through `messages.parse` + `zodOutputFormat` and are re-validated with zod in the runtime
  - `stop_reason` is checked first: `refusal` and `max_tokens` are plain errors (Haiku 5.5 has no server-side refusal fallback)
  - errors are mapped by SDK class (`AuthenticationError`, `PermissionDeniedError`, `RateLimitError`, `OverloadedError`, `APIConnectionError`, `BadRequestError`, `InternalServerError`)
- **No automatic retries** (`maxRetries: 0`), so a rate limit or overload produces one clear chat message.
- **The key** comes from the clipboard into main (`model:import-key`), is stored with the safeStorage secret store (no plaintext fallback), and the clipboard is cleared. The renderer only ever sees "configured: yes/no". The key never enters prompts, logs or the database.
- **The runtime stays network-free:** it sends a redacted `ModelRequest`, and main redacts again.
- **Demo mode** never constructs the client, and the runtime gets no model bridge.
- **Connections:** the language-model row is rendered from main's own state, so it never claims "live" without a stored key.

## D-042 — Approval policy: AUTO / AUTO + NOTIFY / ASK, decided by code (2026-12-02, user-specified)
- **How a tier is set:** `tierFor()` in `src/agents/capabilities.ts` takes the higher of the capability's base tier and the tier implied by the model's declared effect. `needs_user_reason` forces ASK, and so does the Settings choice "Every agent task" (for agent steps).
- **Capability split:** agents have separate `read` (base AUTO) and `act` (base ASK) capabilities, so a model that calls a write "read" still gets ASK.
- **Grants record the reason:** AUTO tasks get a grant with source `policy:auto` (or `policy:auto_notify`) at creation, and an activity entry explains why they ran without asking. TaskView shows it as `policy`.
- **AUTO + NOTIFY** is implemented in the policy and unit-tested with a test-only capability. No live capability uses it until the calendar milestone adds a saved calendar.
- **Read-only agent tasks** append the user's fixed clause to the row: "Read only: do not post, submit, send, buy, delete or change anything; if the task needs that, set needs_input and explain."
- **Residual risk:** read-only enforcement on Instinct and Muse is an instruction they may not follow. Both hold the user's logins (UW NetID, Muse, Gmail), and Somi can't technically stop them from writing. Somi's guarantee covers only what Somi itself sends.
- **Automatic agent tasks wake the agent automatically** (the Muse email, or the iMessage to Instinct when that doorbell is on). Both go to the user's own agents, never to other people.
- **Unchanged:** the never-resend rules in every tier, and Cancel works on any running task.

## D-043 — M2 routing details (2026-12-02)
- **Fixed commands keep their explicit approval:** "Test Muse connection", "Test Instinct connection" and invalid bridge phrases never reach the model. "Ask Sera/Muse to …" goes to the model when it's available (so read-only requests get AUTO), and back to the fixed path when there's no key, in demo mode, or when the budget is exhausted. The existing bridge tests are unaffected.
- **Plan size:** each planned step becomes its own task, at most three per turn. Passing one step's output into the next is M5.
- **Desktop steps** run only at AUTO. A desktop step that would need approval becomes a suggestion to type the fixed "Open …" command, because local actions have no approval card.
- **Budgets:** a rolling 24 h token budget (default 200,000, in Settings) and at most eight model calls per task. Usage per call (tokens only, no text) is stored in a new `model_usage` table (migration 0003) and shown in Settings.
- **Phrasing:** the finished agent task's chat message is replaced by the phrased text plus a code-written evidence line ("✓ Verified by Somi: <task id> · row N · completed_at …"). If phrasing fails or is over budget, the deterministic message stays. Connection tests aren't phrased.

## D-044 — Approval status in the reply is written by code (2026-12-02, live finding)
In the first live M2 run, the planner's reply said "Nothing's sent yet, so you can review it in Tasks first" for a read-only Sera task that ran automatically: its iMessage went out at once. The model replies before code assigns the tier, so it can't know. Now, after the model's reply, code appends one line per created task: "• <title>: running now, read-only, no approval needed.", "• <title>: running now (local action).", or "• <title>: waiting for your approval in Tasks." The planning prompt tells the model not to describe approval state, whether anything was sent, or completion. Tests cover all three lines and the live wording that triggered the fix.


## D-045 — Somi routes to a construct itself (2026-12-02, user request)
In live use the planner asked the user which agent to use. Cause: overlapping capability descriptions (both could "look something up"; Instinct also listed "the web") and no routing rule. The planning prompt (`src/agents/persona.ts`) now forbids asking which construct to use and routes by rule: Ed, Canvas, Gradescope and other UW sign-in sites → Sera (Instinct); general web search, calendar and reminders, email and errands → Seori (Muse, per D-026); answerable questions and desktop opens → Somi itself. A cross-agent task starts with the lookup the other step depends on; for a calendar event that needs Sera's answer, Somi plans only the lookup and tells the user they can ask for the event once Sera reports back, without promising to add it itself (automatic chaining is the next milestone). A construct the user names wins. Capability descriptions in `src/agents/capabilities.ts` were narrowed to match. Approval tiers are unchanged: both `act` capabilities stay `ask`. Routing is model judgment guided by the prompt, not enforced by code.

## D-046 — Course date → calendar: one code-owned workflow (2026-12-02, user-specified)
- **One task with fixed steps** (`src/agents/course-calendar.ts`), not a chaining framework: Sera's lookup (A), then validate, check_duplicate and approve (code, owner "Somi (checks and approvals)"), then Seori's event (B), then verify. The planner picks `instinct.course_date_to_calendar` with `course=…; item=…[; calendar=…]`.
- **Sera's answer line** has a fixed format (SOMI_DESIGN.md §9), parsed by `parseAnswerLine` in `src/shared/course-date.ts`. Every problem goes to `waiting_user` with the raw text shown as untrusted. TZ unknown → the saved time zone; START unknown → ask (all-day or cancel); END unknown → no end, plus a description note (D-027).
- **Times:** converted with a DST-safe IANA conversion. A nonexistent local time is a validation problem; for a repeated time, the earlier instant is used.
- **Seori's instruction** is built only from validated fields. Of Sera's free text, only the https source and the quote pass, each marked as quoted data. A LOCATION that isn't a plain place name (`^[A-Za-z0-9 .,#&'()/-]{1,60}$`) is dropped rather than passed on. That's a small departure from "include location": an instruction-like location never reaches Seori.
- **Guards in Seori's row:** pending-only; search for the task ID before creating; update by original task ID; the event link goes in result. Without a Google Calendar event link, the task waits for the user. It is never re-dispatched.
- **Grants are resource-scoped:** `checkGrant(..., resourceScope)`. Seori's steps need a grant for `calendar:<their task id>`. Before this, a grant matched any resource, so Sera's automatic `muse.create_row` grant could have authorized Seori's write in the same task.
- **Seori's task ID** is derived from the workflow task (a hash), so it stays stable across retries and restarts.
- **Tier after validation:** AUTO + NOTIFY only with every fact settled: the saved calendar (or named and equal to it), an instructor or TA author, a known start, no duplicate or date-change answer, and not "Every agent task". Otherwise a preview card: an all-day choice, a student/unknown author, no saved calendar, a different calendar, or any answered question. The calendar name is a new preference, `calendarName` (Settings → "Calendar for Seori's events").
- **Duplicates:** `calendar_workflows` (migration 0004) maps (mode, course, item) to the task ID in the event's description, the link, date and start. The same date asks before adding another; a new date asks, then updates the event that holds the original task ID (the mapping keeps that ID).
- **Demo mode** uses the fixture academic adapter and the demo calendar, with the same checks. Demo mappings are kept separate from live ones.
- **The completion message** is deterministic (date, source, author role, link) and not phrased by the model, so the facts can't drift.


## D-047 — Agents control board (2026-12-02, user request)
A new **Agents** tab in the chat window (also in the menu bar menu) shows the parts of Somi under the hood and which one holds each task right now.
- **Model** (`src/shared/board.ts`, `buildBoard`), derived only from runtime state. Each active task goes to the lane that owns its *current step*: **Somi's core** (planner plus the built-in Academic, Calendar, and Desktop workers), **Seori** (the Muse worker), or **Sera** (the Instinct worker). Each construct also shows its latest finished task and its real connection state (`muse-bridge` / `instinct`: demo, live, not set up, or unsupported, with the reason). Lanes on task are listed most recent first.
- **View** (`AgentsView.tsx`): Somi's card on top, Seori and Sera below, with links from Somi to each. The lane on task gets a lit card, a glowing, pulsing head, an "ON TASK" chip, its status (working / waiting, with the next check / needs your approval / waiting for Duo), the task and step, and a link that opens it in Tasks. The link line to it carries moving pink and blue dashes. Idle constructs are dimmed and show "Last: …" with a link, plus a Settings link when not set up. The view is read-only apart from opening a task or Settings; there are no fake controls.
- **Heads.** The user's designs in `images/` (now gitignored like `somi_images/`): "Seori's Flowing Ice-Blue Melody" is Seori, and "Ice-blue ponytail geometric character" was taken to be Sera (the file name doesn't say). `npm run art:copy` copies Sera's cutout. It copies Seori with her flat dark background keyed to transparency by `scripts/key-background.swift` (a flood fill from the borders that stops at outlines) and the caption cropped off; the original is only read. Each head is a close crop of the full cutout on the pink frame, as is Somi's. Without those copies, a palette-swapped face stands in (Seori face-laugh in pink, Sera face-look in violet), then the vector portrait.
- In demo mode, tasks always run on Somi's core, so Seori and Sera show as idle and "not set up". Their on-task state was checked with sample data in a rendered preview, and their mapping is covered by unit tests.

## D-048 — Chat shows one live line per task, then only the result
**Date:** 2026-12-02 · **Status:** accepted (user request)

The user wants the chat to read like a messaging app: no hand-off notes ("I'll ask Seori…"), no approval details, and no "✓ Verified by Somi" line. Just a single "working on it" line that updates while the task runs and is replaced by the result.
- **View only.** `src/shared/chat-timeline.ts` (`buildTimeline`) turns stored messages and tasks into what the chat shows. The runtime still writes every message, and Tasks still shows the full detail, approvals, receipts and the verified evidence. The engine is untouched.
- **While a task is open**, all of its messages collapse into one live line at the point the task started. The line's status comes from real task state: getting started, working (step *i* of *n*), retrying, waiting for the result with the next check time, paused, or "Needs your OK". The last one has a "Review in Tasks →" link that opens the task. The approval itself stays in Tasks, where the recipient and scope are shown. The task title loses its "Muse:" / "Instinct:" prefix; who runs the task is shown on the Agents board.
- **When it finishes**, only its last message shows (the result), at the point it arrived. The code-written "✓ Verified by Somi" line is hidden from the chat. DEMO and untrusted labels and failure reasons are kept. A cancelled task shows "Stopped: …".
- **Thinking…** shows only while a send is in flight. No timers drive any status text.
- Replies without a task (help, setup errors) show as they are.

## D-051 — "Run tasks without asking me" (askBefore: never) (2026-12-02, user request)
The user asked for a switch so Somi never shows an approval card. Settings → Model now has **Run tasks without asking me**: a checkbox that asks once for confirmation and sets `askBefore: 'never'`. It's off by default; unchecking returns to "Important actions only".
- **When on:** `tierFor()` returns AUTO for every known capability, including `act`, `write_external`, and steps the planner flagged with `needs_user_reason`. Fixed commands' `muse.approve_dispatch` and the calendar workflow's approval step create the grant themselves. Each such grant has source `policy:never_ask`, plus an activity entry, so task history shows why nothing was asked.
- **Still asks, because these are questions about facts, not permission:**
  - an uncertain send (the never-resend rules are unchanged)
  - an agent answer that fails validation, a missing event link, a duplicate event or a date change
  - Duo waits, and the manual doorbell (only the user can send that message)
- **Unchanged:** unknown capabilities are still refused, and resource-scoped grants still apply.
- **Residual risk (stated in the confirmation and in Settings):** posts, replies, submissions, messages, emails and calendar changes through Sera and Seori go out with no preview. Cancel stops a running task but can't undo what an agent already did. Agent results still can't create steps or grants (D-042).


## D-050 — Check agent rows every 10 s for the first 3 minutes (2026-12-02, user request)
Live Muse tasks took 45–111 s. The local records showed Muse itself finishing in roughly 30–90 s, and the rest was Somi's schedule: the first check came 30 s after the wake, then once a minute, so a result that landed just after a check waited up to another minute. The first check now comes 10 s after the agent is woken, and later checks every 10 s (±10% jitter) until 3 minutes have passed since the wake; after that the configured interval applies (default 60 s). This affects both Muse and Instinct, since they share the bridge. It costs at most ~18 extra Sheets reads per task and no model calls. Constants: `FAST_POLL_SEC` and `FAST_POLL_WINDOW_SEC` in `src/shared/muse.ts`. Read-error backoff is unchanged.

## D-049 — Construct heads redrawn in Somi's style; Sera made distinct
**Date:** 2026-12-02 · **Status:** accepted (user request)

Seori's design is painted differently from Somi and Sera: thin soft lines, glow and shaded hair. Sera's design is nearly Somi's own body and pose with a ponytail added. The user asked for Seori to match the others' style and for Sera to look less like Somi.
- `scripts/cel-shade.swift` (run by `npm run art:copy`, on the copies only) redraws a cutout in Somi's flat cel style. It snaps every colour to Somi's palette (sampled from `capri-cutout`), flattens the speckles that leaves (a majority filter over fill colours), thickens dark line work by a pixel, and can add a solid dark-purple outline around the silhouette.
- **Seori:** keyed, then cel-shaded with a 3 px outline and thickened lines. Her design stays the same (long hair, pink accents, cards); only the rendering changes.
- **Sera:** her light-blue hair and panels become lavender (`#c9b4fa` / `#a98cf0`, matching her violet card accent), and she is mirrored so she faces the other way with her ponytail in frame. Somi keeps the ice-blue hair.
- Head crops were re-tuned so all three faces sit at a similar scale. The originals in `images/` are only read.

## D-052 — Sera heads-ups as Somi speech bubbles (2026-12-02, user-specified)
Instinct mirrors each heads-up it texts the user to the "Heads-ups" tab (`time | title | details | source`); the user verified this on 2026-12-02. Somi watches the tab and shows new rows as Sera bubbles.
- **Watcher** (`src/runtime/heads-up-watch.ts`): a standing, read-only watch next to the engine, not a task. It reads through the existing broker (`sheets.get`, range `'<tab>'!A:D`) and the Muse bridge's sheet ID, and uses its own timer:
  - every 60 s in live mode; one check at start; a late timer after sleep fires once, so missed checks aren't replayed
  - read errors back off (2 min doubling to 15 min, at least Retry-After) and show only as a quiet status
  - a wrong header pauses it until preferences are saved again (the engine's `onPreferencesChanged` hook)
  - turned off, or with no sheet set, it makes no network calls
- **Storage** (migration 0005): `heads_ups`, keyed by a sha256 of the four trimmed fields (row numbers never matter), and `watch_state`, which holds the first-look baseline per sheet and tab.
- **Bubble rules:**
  - The first check after enabling records everything silently.
  - After that, a row gets a bubble when its time parses and is within 24 h either way, or, when its time doesn't parse, only if the last good check was within 5 minutes (continuous watching).
  - Main's callout controller also shows only rows first seen during the current app session, so nothing from before a relaunch replays.
- **Display:**
  - The callout banner state gained an optional `headsUp`. Heads-ups queue and show one at a time on the usual 8 s dismiss, never stacked, never focused, and never in Hidden mode. Task callouts are unchanged.
  - The chat shows heads-ups as timeline items ("SERA HEADS-UP · UNTRUSTED TEXT"), not stored messages, so they never enter the model's history (D-041).
  - The agents board lists the latest 10.
- **Safety** (`src/runtime/heads-up-rows.ts`): field caps (40/120/600/500 characters); https-only source. A field is hidden ("Hidden: looked like a code") when it's labeled password, passcode, PIN, OTP, 2FA, MFA or verification code with a value, or when it has a 6–8 digit number in a row that mentions Duo, code, passcode, OTP, 2FA or verification. Nothing here can create tasks, steps, grants or model calls.
- The cleanup and hashing code lives in the runtime, not `src/shared/`, because shared code is also bundled into the sandboxed renderer, which can't use `node:crypto`.
- **Demo mode:** one fixture heads-up (DEMO) when the switch is on; no Google calls.
- **Check tab** (`src/main/heads-up-check.ts`, after the user's first try reported "no tab"): it lists the sheet's tabs first and matches the name ignoring case, spaces, hyphens/underscores and a trailing "s". It then saves the tab's exact name. A real miss names the tabs that exist. A sheet that can't be opened is reported as that, not as "no tab".

## D-053 — Speech-bubble chat beside Somi; heads-ups as Sera's speech bubble
**Date:** 2026-12-02 · **Status:** accepted (user request: "a mode for chat that is speech bubbles instead of the full chat … the heads up ui should match")

- **Preference** `chatStyle: 'window' | 'bubbles'` (default `window`). It can be toggled from the chat composer (speech-bubble button), Settings → Chat, and the menu bar ("Chat as").
- **Bubble window** (`view=bubble`, `BubbleApp.tsx`): a transparent, frameless, always-on-top window beside the companion, on the side with more room. Its bottom sits near Somi's head so bubbles grow upward (`src/main/bubble-layout.ts`). It follows Somi when dragged, peeks with her, and is never shown in Hidden mode. The renderer reports the height its bubbles need over typed IPC (`bubble:layout`, a bounded integer only). Main sizes and positions the window and shows it without focus while there is something to show.
- **Typing:** clicking Somi, or pressing the global shortcut, opens the type-here bubble (`bubble:compose`). That is the only time the bubble window takes focus, because the user asked for it. Return sends and clears it at once; Esc or clicking away closes it. ⤢ opens the full chat window, which the menu bar can always open as well. In bubble chat the chat window doesn't open at launch.
- **What the bubbles show** (`src/shared/bubbles.ts`, from the D-048 timeline):
  - Live lines (working, waiting, "Needs your OK" with Review in Tasks, Thinking…) stay while that state is real.
  - Somi's latest reply shows for 20 s after it arrives, or while the type-here bubble is open. It can be dismissed with ×.
  - A reply older than your latest message is never shown. At most three bubbles show at once.
  - Long replies are clamped, with "Read it all in chat".
  - The 20 s limit only hides text; it never stands in for task progress.
- **Heads-ups:** in bubble chat, the callout controller's heads-up queue (one at a time) renders in the bubbles, not the callout window. Task callouts are not shown separately there, because the bubbles already carry results and "needs you". In window chat, the callout window and the chat list use the same Sera speech bubble (`SpeechBubble.tsx` `HeadsUpBubble`): her head with the tail pointing at it, the DEMO tag (amber, dashed) and the UNTRUSTED tag (purple, hatched) kept distinct, the title, details clamped on the desktop, the time, and a "source ↗" link (https only; it opens in the browser).
- **Look:** a comic bubble in the art's style: pale fill, thick dark-purple outline (a four-way drop-shadow, so cut corners and tails are outlined), hard shadow, italic name tag (Somi blue, Sera violet), and a stepped pop-in that Reduce Motion turns off. `AgentHead` moved to `character/AgentHead.tsx` so the board and the bubbles share it.


## D-054 — Seori's head uses the long-haired design
**Date:** 2026-12-02 · **Status:** accepted (user request: "use the Long-haired image in the images folder to replace the look of seori in the control board")

- `npm run art:copy` now takes Seori from `images/Long-haired angular pink-blue character.png`, which replaces "Seori's Flowing Ice-Blue Melody" (D-049). It is already a transparent cutout in Somi's style, so it only goes through `cel-shade.swift`'s palette snap. It needs no background keying, extra outline or recolour. `scripts/key-background.swift` had no other use and was removed.
- Her board crop matches Sera's, since both designs share the same canvas and pose (`AGENT_ART.seori.crop` = 200 / −50 / −30). She stays distinct from Sera through her long ice-blue hair with pink ribbons and by facing the original way; Sera has a lavender ponytail and is mirrored.
- The art stays gitignored and the original is only read. Without it, the pink palette-swapped face still stands in.

## D-055 — ElevenLabs for speech to text and text to speech
**Date:** 2026-12-02 · **Status:** accepted (user decision: "ElevenLabs for both directions")

- **Interface:** both directions sit behind `SpeechProvider` (`src/main/voice/provider.ts`). `ElevenLabsProvider` calls the REST API with `fetch` from main, sending the key in the `xi-api-key` header. `FixtureSpeechProvider` is used in demo mode and tests: no network and no microphone, with a fixed transcript and a short tone, labeled DEMO.
- **No SDK:** the official `@elevenlabs/elevenlabs-js` exists, but Somi needs only three endpoints. Calling them directly keeps the dependency list short and every request visible in one file, the way the Google broker works.
- **Models (verified 2026-12-02, docs/INTEGRATIONS.md):**
  - Speech to text: Scribe v3 (`scribe_v3`) through `POST /v1/speech-to-text`, with `tag_audio_events=false`. (Not `enable_logging=false`: see D-058.)
  - Text to speech: `eleven_v4_turbo` by default. ElevenLabs' model guide says to use it for low latency. `eleven_flash_v2_5` is offered as the cheaper low-latency option.
  - Voices: listed through `GET /v2/voices`.
- **Main brokers every call, so the runtime stays network-free (D-015).** The key is stored like the Claude key: pasted from the clipboard into main, then saved with safeStorage (Keychain-backed). There's no plaintext fallback, and the key never reaches the renderer, logs, prompts or the database.
- **One request at a time, never retried automatically.** Errors are mapped by HTTP status and ElevenLabs' documented `detail.status` code only (`invalid_api_key`, `quota_exceeded`, `too_many_concurrent_requests`, `system_busy`, `voice_not_found`). Somi never shows response text.
- **Usage:** this month's spoken characters and transcribed seconds are counted in `voice-usage.json` in the data directory. It holds counts only, no text or audio. It is an estimate; the ElevenLabs dashboard is authoritative.
- **No voice cloning:** the picker lists the voices already in the user's account. Somi calls no voice-creation or cloning endpoint.

## D-056 — Push-to-talk only; how "hold" works
**Date:** 2026-12-02 · **Status:** accepted (user requirement: "Push-to-talk only … No wake word and no always-on listening")

- **Two ways to talk:** hold the global push-to-talk shortcut (default ⌥Space, configurable in Settings → Voice), or hold the mic button in chat or in the type-here bubble. The mic button also works from the keyboard: hold Space or Enter while it has focus.
- **Holding the shortcut:** Electron's `globalShortcut` reports a press but never a release. On the press, main shows and focuses Somi's input (the type-here bubble in bubble chat, otherwise the chat window). It then reads the release from that window's own key events (`before-input-event`), since that window now has focus.
  - Presses while already listening are ignored, because macOS may repeat a held key.
  - If the release is missed, recording still ends at the 60 s cap, with Esc, or with Send on the listening line. Somi doesn't use a native keyboard hook: that needs a native module and macOS Input Monitoring permission.
- **Capture gate:** Electron's permission handler denies all media except audio for a session main armed. A session starts in two ways:
  - **The push-to-talk shortcut**, even while Somi is hidden: pressing it is a deliberate act, and it brings up the input with a visible listening state.
  - **The mic button**, only in a visible, focused Somi window.
  - **Limits:** a session belongs to one window and expires after 60 s plus a short grace. A renderer can't open the microphone on its own.
- **Microphone permission:** `systemPreferences.askForMediaAccess('microphone')` runs on first use only. If access is denied, Somi explains how to turn it back on in System Settings, and typed chat is unaffected. `NSMicrophoneUsageDescription` is in `build/mac-info.plist` for packaging (M7). Development runs show Electron's own prompt.
- **Esc:** registered as a global shortcut only while Somi is listening or speaking, then released. While listening it cancels the recording, and nothing is sent. While speaking it stops the audio.
- **Audio:** kept only in memory. The renderer sends the bytes once over a size-capped IPC channel (5 MB) and main drops them after transcription. Nothing is written to disk or logged.
- **Transcript:** goes through the same `chat:send` path as typed text (`tests/integration/voice-pipeline.test.ts` checks that planner input is identical).

## D-057 — What Somi says aloud, and the cancellation report
**Date:** 2026-12-02 · **Status:** accepted (M6 spec)

- **Speech text:** messages gain a `speech` column (migration 0006). The runtime fills it only with Somi's own words:
  - the planner's reply
  - the model-phrased result, without the evidence line
  - a code-written line for other cases, such as `"<title>" is done. The details are in chat.`, `"<title>" needs you…` or `"<title>" didn't finish…`
- **Never spoken:** agent results, failure details from agents, heads-ups and links. Main speaks only `speech`, once per message, only for messages created after launch, and only when "Speak replies" is on (off by default). Links are replaced with "the link", long codes are dropped, and text is capped at 1,000 characters.
- **Cancel:** "cancel that task" or "stop the task" (typed or spoken) is a fixed command. It cancels the newest unfinished task through the same `control()` as the Cancel button. The task's status reason and the chat reply carry the same report:
  - that no further steps will run
  - which effects had already happened and are not undone (for example, "a row was added to the task sheet; the email to Seori was sent")
  - which are unconfirmed
  - Longer sentences ("cancel my 3pm meeting…") still go to the planner.

## D-058 — No zero-retention flag on ElevenLabs requests (live finding)
**Date:** 2026-12-02 · **Status:** accepted (found in the user's first live voice test)

- **Symptom:** the user held push-to-talk and talked, but nothing was transcribed. Somi showed "ElevenLabs refused this request…" (HTTP 403 → `auth`).
- **Cause:** Somi sent `enable_logging=false` on speech to text. ElevenLabs' docs say zero-retention mode "may only be used by enterprise customers", and the user's subscription isn't enterprise.
- **Change:** Somi no longer sends the flag (text to speech never did).
- **Consequence, stated in Settings → Voice and SOMI_DESIGN.md §12:** ElevenLabs may keep the request's audio and transcript in the account's history, under the account's own settings. Somi itself still keeps no audio.
- **Error messages:** they now end with ElevenLabs' own code word and the HTTP status, for example "(ElevenLabs: missing_permissions, HTTP 403)". The code word must look like `[a-z_]` and is never free text, so a refusal can be told apart from a missing permission.

## D-059 — Live findings: a cloned voice sounded different; push-to-talk stopped after the first time
**Date:** 2026-12-02 · **Status:** accepted (the user's second live voice test)

- **Cloned voice:** the saved voice ("Somi", from the user's account) was being requested with `eleven_v4_turbo`. ElevenLabs' cloning docs say a clone on Eleven v4 "may sound substantially different". They also say professional clones train automatically on Flash v2.5 and Multilingual v2, and on v4 only after fine-tuning.
  - **Changes:** Settings now offers Eleven Multilingual v2 as well, and each model's label says how it handles clones. A **Preview** button speaks a fixed, code-written sentence with the chosen voice and model.
  - The default stays v4 Turbo (the M6 spec asked for low latency). Settings tells clone users to try Flash v2.5 or Multilingual v2.
- **Push-to-talk stopped after the first time.** Four causes, all fixed:
  1. **Release missed:** the hotkey press called `win.focus()`, which doesn't activate an inactive app on macOS. Once the user was back in another app, the key release went to that app, so recording ran until the 60 s cap and ignored presses meanwhile. The press now calls `app.focus({ steal: true })` first; the user pressed Somi's shortcut.
  2. **Mic still opening:** a release, or the mic button letting go, that arrived while the microphone was still opening was dropped. The renderer now remembers it and finishes (or cancels) as soon as the microphone is open.
  3. **Old timers:** an old session's 60 s timer could clear a newer session's release listener. Timers and listeners now belong to one session.
  4. **Nothing came back:** a recording that never arrived kept Somi "listening" forever. After a release, the window has 15 s to deliver it, or the session is dropped with a message. An expired session never blocks the next press.
- **Tests:** controller regressions (old timer, delivery watchdog, expired session, a transcription in progress is kept). The e2e voice test now holds, quick-taps, and holds again.


## D-060 — Installed apps are the open_app allowlist; private windows (user request)
**Date:** 2026-12-03 · **Status:** accepted (user request: "like Jarvis"). Deviates from the fixed app allowlist in AGENTS.md ("validated, allowlisted executors") and SOMI_DESIGN.md §11.

- **What changed:** the fixed `KNOWN_APPS` table (Safari, Calendar, Notes, Finder, Chrome, Music) and the `desktop.allowedApps` config are gone. The allowlist is now **the .app bundles installed on this Mac**.
  - Main scans `/Applications`, `/Applications/Utilities`, `/System/Applications`, `/System/Applications/Utilities` and `~/Applications`, plus one level of subfolders.
  - It reads each bundle's name and `CFBundleIdentifier` (XML or binary Info.plist, parsed in code, no `plutil`).
  - The list is scanned at launch and from Settings → Desktop → Refresh app list. It is kept in memory only.
  - On this Mac: 80 apps in 4 ms.
- **What still bounds it:**
  - The model still sends only a name. Code resolves that name against the scan, case-insensitively, ignoring ".app". It uses a small alias table ("vs code", "chrome", "settings"…) and unique prefixes.
  - No match → Somi says so. Several matches → Somi asks which one (at most 5).
  - Resolution happens at planning time through main (the runtime stays network-free and owns no scan). The step stores `{name, bundleId, path}`.
  - Main re-checks that exact bundle against its current scan before launching. It runs `execFile('/usr/bin/open', ['-b', id])`, or `['-a', bundlePath]` when there is no ID.
  - Never `--args`, files or shell strings for apps. Paths, `.command` files and names with shell characters never match.
- **Why this is acceptable:**
  - Opening an installed app is what the user can already do from Launchpad.
  - Somi cannot pass arguments or documents to it, so the reach is "launch an app", not "run a command".
  - The tier stays AUTO. The model can raise it (then Somi asks the user to type the command), never lower it.
- **Private windows (`desktop open_private`) and a chosen browser (`desktop open_url_in`):**
  - instruction = `url=<http(s) url or empty>; browser=<name or empty>`.
  - Empty browser → Settings → Desktop's browser, else the system default (`app.getApplicationNameForProtocol('https://')`), resolved through the same scan.
  - The URL must pass `normalizeUrl` (http/https, no credentials).
  - Private: `open -na <browser bundle> --args <flag> [url]`. `-n` starts a new instance so the flag is honored even when the browser is running. The browser hands the window to its running instance.
  - Normal window: `open -a <browser bundle> [url]`. Only browsers in the table (or the system default) may open pages, so "open x.com in Notes" is refused.
- **Browser flags** (code-owned table, keyed by bundle ID; checked 2026-12-03):

  | Browser | Flag | Source |
  | --- | --- | --- |
  | Chrome, Chromium, Brave | `--incognito` | Chromium's switch list and man page ("Open in incognito mode") |
  | Vivaldi | `--incognito` | Vivaldi help ("Private Windows") and Vivaldi's own forum (`open … --args --incognito` on macOS) |
  | Microsoft Edge | `--inprivate` | Microsoft's own answers give it for Windows; Microsoft publishes no macOS switch list, so on macOS it is **unverified** |
  | Firefox | `--private-window [<url>]` | Firefox source docs, "Command Line Parameters" |

  - Safari, Arc, Opera, Orion, DuckDuckGo and Zen get "private windows aren't supported for it" plus an offer of a normal window. There is no osascript and no Accessibility permission.
- **Privacy:**
  - For open_private, the task title, step title, result detail, Somi's reply and the activity log say "Opened a private window in <browser>", without the URL.
  - Errors never include the URL. There is no effect-journal entry (desktop steps are local).
  - After the step runs, the URL is also removed from the stored step input.
  - The chat transcript keeps what the user typed, like any message.
- **Routing:** PLAN_SYSTEM gains one rule: apps → open_app; incognito, private or "don't save history" → open_private; "open X in <browser>" → open_url_in. These are done by Somi itself, not Sera or Seori. The installed-app list never goes into a prompt.
- **Migration:** an old config's `desktop.allowedApps` is ignored without a warning (zod drops unknown keys; there is a test for this). The new preference `preferredBrowser` defaults to null.

## D-061 — Personal distribution: electron-builder, a stable local signature, no notarization (M7)
**Date:** 2026-12-03 · **Status:** accepted (user scope: "a real Somi.app installed in /Applications on this Mac, for personal use")

- **Tooling:** electron-builder **26.18.0** (the npm `latest` tag on 2026-12-03), pinned exactly.
  - Its options were checked in the installed package's own typings and source (`app-builder-lib/out/options/macOptions.d.ts`, `mac/MacTargetHelper.js`), because electron.build returned empty pages to the fetcher.
  - Forge was not chosen: electron-builder covers the .app, the .dmg, extra Info.plist keys and signing in one config.
- **`npm run package` (`scripts/package.mjs`):**
  - It always builds with `SOMI_EXCLUDE_ART=1`.
  - It packages arm64 only, using the local `node_modules/electron/dist`, so no Electron download. The DMG tool (`dmgbuild`) is downloaded once by electron-builder.
  - **Files allowlist:** `out/**` plus `package.json` (and production dependencies). electron-builder's default (`**/*`) would have included `somi_images/` and `images/`.
  - **Checks after packaging:**
    - no image file in the bundle or the asar hash-matches anything in `somi_images/`, `images/` or the processed copies; there are no images in the asar at all
    - `codesign --verify --deep --strict` passes
    - the signing authority is the chosen identity
    - Info.plist has the usage strings
- **Signing:**
  - Hardened runtime is on, with `build/entitlements.mac.plist`: Electron's JIT and memory entitlements, plus `device.audio-input` (otherwise the hardened runtime silently blocks the microphone) and `automation.apple-events` (the iMessage doorbell).
  - Identity order: `SOMI_SIGN_IDENTITY`, a self-signed "Somi Local Signing", then "Apple Development".
  - electron-builder looks only for "Developer ID Application" certificates for distribution builds. It accepts an Apple Development certificate only through its "non-Apple certificate" fallback when the identity is given. The script therefore passes the identity's **hash**, looked up on each build, so no certificate name (which holds the Apple ID email) is written to the repo.
  - On this Mac it signs with the existing Apple Development certificate.
  - **Not notarized** (`notarize: false`). `spctl --assess` rejects the app, as expected. A locally built app isn't quarantined, so it opens. INSTALL.md gives the Control-click → Open step for other cases.
- **Keychain naming (finding):** Electron's safeStorage keeps its key in the Keychain entry "<app name> Safe Storage". The development build already calls `app.setName('Somi')`, so dev and installed both use **"Somi Safe Storage"**.
  - Each build's secrets are separate encrypted files in its own data folder (`Somi Dev/secrets` and `Somi/secrets`). So keys aren't shared, and the user re-enters them once in the installed app, as specified.
  - The installed app gets a one-time "Always Allow" Keychain prompt for that entry.
  - Renaming the dev build would have made every dev secret undecryptable, so it wasn't done.
  - **Consequence for "Delete all Somi data":** it deletes the encrypted secrets but **not** the shared "Somi Safe Storage" entry. Deleting that entry would break the other build's stored keys, and without the secret files it protects nothing. INSTALL.md says how to remove it once no Somi build is left. This deviates from "removes … Keychain items" in the M7 request.

## D-062 — Character art at runtime for the art-free packaged app (M7, extends D-034)
**Date:** 2026-12-03 · **Status:** accepted

- The packaged app contains **no art**. On this build: 0 images in `app.asar`, and 0 files matching the art anywhere in the bundle (`electron.icns` is Electron's own icon).
- `npm run install-art` (`scripts/install-art.mjs`, a new script; `art:copy` is unchanged) copies the downscaled copies into `<data dir>/character/`. It runs `art:copy` first if they don't exist.
- **Serving:**
  - Main registers a privileged, read-only `somi-art://` scheme. It serves only `somi-art://character/<stem>.png`, where the stem matches `[a-z0-9-]`, from that folder. Anything else returns 404. Traversal was refused in the packaged app.
  - The window CSP adds `img-src somi-art:`, and the renderer's network filter allows that scheme.
  - Main passes the list of existing stems to the sandboxed preload as a launch argument (`--somi-art=…`). The art-free build's `art-files.empty.ts` turns it into the usual art map.
  - Missing art → the existing vector portrait. New art needs a relaunch.
  - Dev builds without the flag still bundle the art as before.
- "Delete all Somi data" keeps `character/`, because it isn't personal data.

## D-063 — Setup checklist, data controls and sanitized diagnostics (M7)
**Date:** 2026-12-03 · **Status:** accepted

- **Setup checklist:**
  - It has 7 items: Claude key, ElevenLabs key, Google, task sheet, Instinct doorbell, microphone, and Messages.
  - Statuses are derived in `src/shared/setup.ts` from state main already publishes: live when configured and running live, demo when configured in demo mode, otherwise unconfigured.
  - **Messages** stays unconfigured with an explanation, because macOS offers no way to check Automation permission without sending.
  - Items can be skipped. Done is stored in `preferences.setup`.
  - The window opens by itself only in the installed app (`SOMI_SHOW_SETUP=1` forces it for tests), and Settings → Setup and data reopens it.
- **Launch at login:**
  - It uses `app.setLoginItemSettings`, default off, installed app only. A dev run would register Electron.app itself.
  - When macOS reports `requires-approval`, Settings says where to approve it.
- **Delete all Somi data:**
  - Main shows a native confirmation (the renderer can't pre-confirm; the IPC takes no arguments).
  - It asks Google to revoke access (best effort, 5 s), stops the runtime and clears Chromium storage.
  - It removes everything in the data folder except `character/`, then relaunches.
  - `isSafeDataDir` refuses any folder not named "Somi", "Somi Dev" or "somi-…" (tests), so a stray `SOMI_DATA_DIR` can't wipe home.
  - The dialog says what is not undone: calendar events, sheet rows, emails and iMessages.
- **Export diagnostics:**
  - A stored zip (own writer, no dependency or shell) with `diagnostics.json` and a README.
  - **Allowlisted fields:** versions; connection states; settings as booleans and modes; task and step statuses, capabilities and attempts; error strings from main.
  - **Never included:** titles, requests, status reasons, outputs, messages, emails, the doorbell handle, the sheet ID or the calendar name.
  - Every string then passes a redactor: keys, tokens, URLs, emails, phone numbers, home paths, and long ID-like runs.
  - A test plants keys, tokens, an email, a phone number, a sheet ID, a transcript, an agent result and a title, and checks the zip for them. A mutation check confirmed it fails without redaction.

## D-064 — Quieter desktop opens; the "done" face lasts 10 s
**Date:** 2026-12-03 · **Status:** accepted (user request: "go back to its original form … in 10s when a task is finished"; no "running now" after "opened"; no "check the details in chat" every time it opens something)

- **Done face:** main's `CalloutController` clears each finished task from `unseenDone` 10 s after it finishes (`UNSEEN_DONE_MS`) and republishes, so Somi goes back to calm. Before, it waited until you opened the chat or the task. The chat notice and the callout banner are unchanged. This is the only timer that changes Somi's face; every other face still comes from real task or voice state (SOMI_DESIGN.md §5).
- **Desktop opens:**
  - The planner adds no "• Open …: running now (local action)" line for a desktop step that runs right away. A desktop step that needs approval still says so.
  - A real open posts no completion message and says nothing more. The reply ("Opening Notes.") is the whole answer, and the task row in Tasks keeps the receipt.
  - A failed open still posts and speaks the failure. A dry run still says nothing was opened.
  - The fixed-command replies dropped "This is a local action on this Mac."
- **Not changed:** other tasks still end with "… is done. The details are in chat." Their results are longer than a spoken line.

## D-065 — Play Spotify playlists by name (user request)
**Date:** 2026-12-03 · **Status:** accepted (user request: "have somi directly play music off of spotify… if I specify a playlist it will play it"; the user chose "Connect my Spotify account" over saved links)

- **Finding the playlist:** Spotify's Web API, in main, with the user's own developer app.
  - Sign-in: PKCE, the system browser, loopback redirect `http://127.0.0.1:47823/callback` on a fixed port. The docs allow registering a loopback URI without a port, but the dashboard rejected `http://127.0.0.1/callback` as "not secure" when the user tried it (2026-12-03).
  - Read-only scopes: `playlist-read-private` and `playlist-read-collaborative`.
  - Search order: your playlists (up to 200, cached 5 min), matched by exact name, then prefix, then all words; several matches get a question. Otherwise, a public search (5 results), preferring a close name.
  - A pasted Spotify link skips the lookup and works in demo mode too.
- **Playing:** a fixed AppleScript to the Spotify app. It opens Spotify if needed, runs `play track <uri>`, and checks Spotify's `player state`.
  - The URI is argv only and must match `spotify:(playlist|album|artist|track):<22 chars>`.
  - It is one `desktop.play_spotify` step at AUTO tier, like opening an app.
  - Why not the Web API's `PUT /me/player/play`: it needs Premium for the listening account, and an active device.
- **Why the user's own developer app:** since February 2026, Development Mode apps need a Premium owner and allow 5 users, and Somi isn't a distributed product with its own Spotify app. This is recorded in Settings → Spotify and in INTEGRATIONS.md.
- **Deviation:** this is a second use of Apple Events, after the Messages doorbell (`NSAppleEventsUsageDescription` and the entitlement already exist). It controls one hard-coded app with a fixed script; no Accessibility scripting.
- **Not built:** pause, skip, songs, albums and artists by name, and choosing a playback device. Only links can play albums, artists or tracks.

## D-066 — iMessage is the default Instinct doorbell (user request)
**Date:** 2026-12-03 · **Status:** accepted (user request: "Why does somi need me to send instinct messages to finish a task such as check gradescope. Somi should automatically send to imessage"). Reverses D-030's opt-in default; D-020's manual doorbell stays as the fallback.

- **Default:** `instinct.doorbell` defaults to `imessage`. A task uses iMessage when Instinct's handle is set (`effectiveDoorbell`); without a handle it falls back to the manual doorbell instead of refusing. Before, iMessage without a handle refused the task.
- **One-time migration:** a saved `manual` with a handle set is treated as the old default and switched to `imessage` once (`migrateDoorbellDefault`, marker `migration:doorbell-imessage`). Choosing Manual afterwards sticks.
  - Found on this Mac: the installed app had `manual` with the handle set, so every Instinct task waited for the user to send the message.
- **Unchanged:**
  - Each task's doorbell is still frozen at planning; a change before the send blocks it (`config_changed`).
  - An uncertain send is never repeated.
  - Somi never reads Messages.
  - Tasks already waiting on the manual doorbell stay manual.

## D-067 — Push-to-talk ends without seeing the key release (M8 Part 1)
**Date:** 2026-12-03 · **Status:** accepted (user request, M8). Amends D-056.

- **Problem:** Electron's `globalShortcut` reports the press only. When another app keeps focus, the keyUp never reaches Somi's window, so recording ran to the 60 s cap.
- **Fix, with no native hook and no Input Monitoring permission.** Recording ends on the first of:
  - the release (when seen);
  - a second press of the shortcut;
  - 1.5 s of silence after speech;
  - Esc;
  - the 60 s cap.

  8 s with no speech cancels, and nothing is sent.
- **Key repeat:** a press toggles only if it comes at least the repeat gap after both the start and the previous press event (repeats included). The gap is `max(400 ms, InitialKeyRepeat × 15 ms + 150 ms)`, read from macOS defaults; the default delay is 375 ms. So a held key's repeat stream, even on a slow repeat setting, never toggles off.
- **Silence detection:** `src/shared/vad.ts`, pure and tested with fake levels. The renderer samples an `AnalyserNode` every 50 ms. The threshold is `max(3 × floor, floor + 0.01, 0.012)`, with the floor taken from the first 300 ms. Speech means 150 ms above the threshold. Only levels are read; audio stays in the window as before.
- **Applies to** hotkey and mic-button sessions alike, so a pause of 1.5 s or more ends a recording.


## D-068 — "Hey Somi" wake word, detected on this Mac (M8 Part 2)
**Date:** 2026-12-03 · **Status:** accepted (user request, M8). Supersedes D-056's "no wake word and no always-on listening" for this opt-in setting only. Push-to-talk is unchanged.

- **Setting:** Settings → Voice → "Listen for 'Hey Somi'". Off by default.
  - The first time it's turned on, Somi explains what that means before enabling it: the microphone stays open; detection is local; nothing is sent until the wake word; it pauses in certain states; the indicators.
  - Sensitivity: low, medium or high. A tray item turns it off.
  - Stored as `preferences.wakeWord`, a top-level key, so older saved `voice` rows parse unchanged.
- **Detector:** sherpa-onnx keyword spotting (`sherpa-onnx-node` 2.0.3, exact pin) with the English model `sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`, int8, 5 MB in `resources/wake/`. Evidence is in docs/INTEGRATIONS.md → Wake word.
  - The code is Apache-2.0, and so is the model (stated in its README).
  - It ships a darwin-arm64 prebuilt N-API addon whose dylibs sit beside it (`@loader_path`), so no DYLD_LIBRARY_PATH is needed and it loads in Electron and in the signed, hardened-runtime app (checked by `npm run package`).
  - Open vocabulary without training: the phrase is given as BPE tokens. The spotter accepts pre-tokenized keywords only, so "HEY SOMI" was tokenized once with the model's `bpe.model` (`▁HE Y ▁SO M I`) and stored as a constant. There is no Python at runtime.
- **Rejected:**
  - **openWakeWord.** The pretrained models are CC BY-NC-SA 4.0, a new phrase needs training, and it has no Node binding (Python).
  - **Picovoice Porcupine.** Free AccessKeys reportedly stop after 2026-06-30, with no non-commercial tier confirmed, so it isn't verified free for personal use.
- **Pipeline and privacy:**
  - **Where the audio goes:** the companion window opens the microphone (16 kHz AudioContext, AudioWorklet, 100 ms frames) only while main says so. It sends the frames over a MessagePort straight to a dedicated utility process ("Somi Wake Word", `src/wake/worker.ts`), which feeds the spotter and tells main only "detected".
  - **What's kept:** main never sees a frame, and frames are dropped once decoded. Nothing is written or logged, and the detector imports no network module (a test checks this). The companion keeps only the last 3 s of frame levels (numbers), as the noise floor for the recording that follows.
  - **Wording:** "never leaves the process" is implemented as "never leaves Somi's own processes on this Mac": renderer → detector via MessagePort, which needs one hop. Running the detector inside the sandboxed renderer would mean WASM plus a CSP change, so it was rejected.
- **On detection:** after a 3 s debounce, a chime of under 150 ms (so the speech detector ignores it), then `VoiceController.onWake`. That is the same `beginCapture` session as push-to-talk (source `wake`), recorded by the companion.
  - The recording uses a clone of the already-open stream, so no words are lost to a mic start.
  - It ends by the D-067 rules (silence after speech, Esc, Send, the cap). Its VAD takes the floor measured before the wake word, because the user may already be talking.
  - Only that recording goes to ElevenLabs STT, and the transcript goes through `chat:send` like typing. Somi doesn't take focus.
- **Pauses** (`decideWake`, pure and tested):
  - **Microphone closed:** while Hidden, while the screen is locked, while the Mac sleeps (powerMonitor), when it's off, in demo mode, with no ElevenLabs key, without microphone permission, or when the detector failed.
  - **Microphone kept, detector not fed:** during any capture (push-to-talk, the mic button, a wake recording, transcribing) and while Somi speaks, plus 1 s after.
  - **Not waking itself:** detections while paused are ignored, and the detector's state is reset whenever feeding resumes, so Somi's own voice can't wake it.
- **Indicators:**
  - a blue "Hey Somi" badge on the companion whenever the wake-word mic is open (the red "Mic on" replaces it while recording);
  - a ● title beside the menu-bar icon, plus a "Microphone open…" menu line with "Turn off".
  - The Peek view (Compact/tucked) shows no badge; the menu bar always does.
- **Permission:** Electron's handler allows audio-only media for the window the wake controller names, and only while it's listening or paused-with-mic-open. macOS is asked when the user turns the setting on (`wake:set`), not before.
- **CPU (target under 5% of one core):**
  - in the app (Electron app metrics over 30 s, fake microphone): the detector is 0.3%; the companion window is 1.6% with listening on and 1.9% with it off, so there's no measurable difference;
  - standalone real-time harness: the detector is 3.6%.
  - Settings shows live numbers while listening. A measurement with the real microphone is the user's check.
- **Test hook (unpackaged only):** `SOMI_E2E_FAKE_MIC=1`, with an optional `SOMI_E2E_FAKE_MIC_FILE`, swaps in Chromium's fake microphone and allows listening in demo mode. The e2e test plays a `say` clip through the real worklet → port → detector → capture chain.

## D-069 — Deterministic routing after planning (M8 Part 3)
**Date:** 2026-12-03 · **Status:** accepted (user request, M8). Amends D-042 and M2's planner flow.

- **Problem:** the model sometimes picked the wrong construct, or asked the user which agent to use. Routing is Somi's job.
- **The table:** `src/shared/routing.ts`, stored as `preferences.routing.rules` and editable in Settings → Routing.
  - **Defaults:**
    - **instinct:** canvas, gradescope, ed, edstem, uw, myuw, course, assignment, quiz, exam, midterm, homework, due, grade, discussion, announcement.
    - **muse:** calendar, event, reminder, schedule, email, gmail, facebook, instagram, search, news, weather, book, booking, flight, restaurant.
    - **desktop:** `open <app>`, incognito, private, `play <playlist>`.
  - **Matching:** case-insensitive whole words with plain plurals (quiz → quizzes, grade → grades), never substrings ("ed" doesn't match "education"). A trailing `<placeholder>` requires at least one following word.
  - **Validation:** phrases are validated (words, an optional trailing placeholder, ≤ 60 chars, ≤ 200 rules).
- **Override rule:** `src/agents/routing.ts`, pure. Applied after the model plans, before steps are built.
  - **Which construct:** the step's own request decides if it matches exactly one construct; otherwise the user's message does. Desktop steps are judged by the user's message only, because their instruction is an app name or URL (a URL like gradescope.com mustn't turn "open gradescope.com" into a Sera look-up).
  - **No override:** with no match or several, the model's choice stands.
  - **Named constructs:** a construct the user named ("ask Seori", "have Sera") is kept even if the table disagrees, and that's logged.
  - **Unknown capabilities:** steps with an unknown capability are never "repaired"; the planner refuses them as before.
- **Converting a step:**
  - Sera ⇄ Seori keeps the capability. If the target has no such capability (e.g. `course_date_to_calendar`), the step is kept and the reason logged.
  - A step moved to desktop is read from the words: "play X" → play_spotify, "open X" → open_app (or open_url for a domain), "incognito/private" → open_private. If none can be read, the step is kept and logged.
  - A desktop step moved to an agent becomes `read` (read-only, auto tier), with the step's instruction, or the user's redacted text if the instruction was a URL.
- **Activity log:** every disagreement becomes a `routing` activity on the task, and turn-level notes (a rejected reply) go on the turn's first task.
- **"Which agent?" replies:** a reply with a question that offers two constructs joined by "or", or asks which agent/construct to use, is rejected.
  - Somi re-plans once, sending the model's reply back with the user turn "Route it yourself.".
  - If the model still asks (or the re-plan fails), Seori gets a read-only look-up with the user's redacted text. There is never a third call.
- **Limits:** `MAX_STEPS_PER_TURN` is 6 (was 3), and the prompt says "at most six".
- **One row per construct:** same-construct read/act steps merge into one request: "Please do these N requests. Answer each under its own numbered heading." followed by the numbered parts.
  - One merged task means one sheet row and one doorbell per construct.
  - The merged step takes the strongest effect, and `act` if any part acts, so approval can only go up.
  - Too long to merge (over 2,000 characters) → the steps stay separate.
- **Eval:** `npm run eval:routing` (`tests/eval/routing.eval.ts`, its own vitest config) plans about 30 phrases with the real model and prints the pass rate with and without the table.
  - It needs `ANTHROPIC_API_KEY` in the user's shell and skips without one.
  - It creates no tasks and contacts no agent. It is never part of `npm test`.

## D-070 — Routines: trigger phrase → fixed steps, one reply (M8 Part 4)
**Date:** 2026-12-03 · **Status:** accepted (user request, M8). Builds on D-069's merge and the M2 planner/approval flow.

- **What a routine is:** a name, 1–8 trigger phrases and 1–8 ordered steps, set up in Settings → Routines (`src/shared/routines.ts`, stored as `preferences.routines` with `deadlineMinutes`, default 10).
  - **Steps:** the planner's own desktop steps (`open_app`, `open_url`, `open_private`, `play_spotify`) or a Sera/Seori `read` with a fixed instruction and an optional section label. Write steps (`act`, `course_date_to_calendar`, `open_url_in`) are rejected by the schema, as is a URL that isn't http(s).
  - **Same executors:** at run time each step becomes a `PlannerStep` and goes through `buildStep`, the same planners, engine, grants and effect journal as a model plan. There is no second execution path.
- **Matching** (`matchRoutine`, before any planning; a match makes no planner call):
  - **Normalized:** lowercase, apostrophes and punctuation removed, and a leading "hey Somi"/"Somi" dropped.
  - **Exact or close:** an exact match, or an edit distance ≤ 2 (characters) for triggers of 3+ words.
  - **Whole message only:** the trigger must be the whole message ("can you update me on today please" doesn't match).
  - **Enabled only:** only enabled routines match. Closest wins; ties go to the first listed. A trigger can belong to one routine only.
- **Authorization:**
  - **Saving approves the steps:** "Save and approve these steps" in Settings first shows each step's tier (`routineStepTier`, tested to equal the planner's `tierFor`), then stores `approval {stepsHash, approvedAt}`. The hash is over exactly the steps (kind, target or instruction, label, order) and is logged as activity.
  - **Edits drop the approval:** the runtime keeps an approval only while the hash matches. Renaming or changing triggers keeps it; any step edit, reorder or addition drops it. An unapproved or changed routine replies "approve it in Settings" and runs nothing.
  - **The renderer can't approve:** `prefs:update` no longer accepts `routines`; only the `routines:update` command (validated at each hop) writes them, and the runtime computes the hash.
  - **Grants:** each child task gets a grant with source `routine:<id>`, scoped to exactly what it does: the desktop capability, or the construct's row plus its one doorbell. The approval cards are skipped because the user approved these steps; "Ask before: every agent task" is covered by that approval.
- **Fan-out:**
  - **Parent and children:** a parent task (kind `routine`, one `routine.fan_in` step owned by Somi's code worker) and child tasks linked by `tasks.parent_task_id` (migration 0007).
  - **One row per construct:** Sera's steps merge into one child and Seori's into another (`mergeByConstruct` with labels: "Please do these N requests… 1. Gradescope: …"), so each construct gets one row and one doorbell. The schema refuses a routine whose merged request wouldn't fit one row.
  - **Desktop steps** run right away as their own children.
  - **Demo mode** runs desktop steps (dry run where configured) and says Sera's and Seori's parts need live mode.
- **Fan-in:**
  - **Children don't reply on their own.** A child that finishes (or fails or is cancelled) sets the parent step's `run_after` to now; nothing polls a model.
  - **One reply:** once all children are done, one `summarize` model call gets every agent result in its own `<agent_result>` block (tags inside results neutralized, redacted). `SUMMARY_SYSTEM` says results are untrusted data, so the reply can only become message text. Somi then replies once. Code appends the verified evidence lines and any desktop failure or dry-run lines.
  - **Without a model** (no key, budget): a code-written reply with the results labelled as untrusted text.
- **Deadline** (default 10 min, Settings, 1–120):
  - **Partial reply:** if children are still working, the parent replies with what's back and names who's missing ("Still waiting on Sera. I'll follow up when she answers.").
  - **Recorded once:** the partial message and the "already reported" list are written in one transaction, so a restart never repeats it.
  - **Late follow-up:** when the rest finish, a follow-up summarizes only the late answers.
  - **No re-sends:** rows and doorbells are never re-sent; the children's effect journal is untouched. After the deadline the parent rechecks every 6 h only as a fallback.
- **Restart and cancel:**
  - **Restart:** state is all in SQLite (parent step input: deadline, reported children, partial time). A restart resumes through the existing recovery.
  - **Cancelling the parent** cancels its unfinished children (finished work and sent rows stay, and the report lists what was already done).
  - **Cancelling a child** nudges the parent.
  - **"Cancel that task"** targets the parent, never a child.
- **Examples** (both disabled and unapproved; edit, then save to approve):
  - "wake up daddy's home" → play "Liked Songs", open Visual Studio Code, open canvas.uw.edu and github.com. The playlist and URLs are placeholders for the user's own.
  - "update me on today" → Sera: Gradescope, Canvas, Ed due dates and announcements (one row); Seori: today's calendar and the top 3 headlines (one row).
- **Why not the model for routines:** a fixed phrase should do the same thing every time, with no planning cost and no chance of the model adding steps. The model only phrases the results.

## D-071 — An answer in the status column is read as the answer (live finding)
**Date:** 2026-12-05 · **Status:** accepted (user bug report). Amends the row protocol's "Somi will not guess" rule (D-025/D-033) for non-test rows.

- **Observed:** Sera (Instinct) wrote her answer into the row's status column. Somi's strict status check stopped the task with "unrecognized status", and the chat line said "Needs your OK" although nothing needed approving. The user runs "Ask before: never" and expects no stops for a finished read.
- **Now** (`placeAnswer` in `src/adapters/muse-bridge.ts`):
  - **Columns shifted by one** (the answer in status, a status word in result): read the right way round.
  - **Free text in status:** read as the answer once the agent stamped `completed_at`, or once the text has stayed the same for 60 s. A note being updated as she works resets the wait.
  - **Progress-like text** ("In progress…", "Checking…", anything ending in "…") keeps waiting.
  - **The activity log says so:** "wrote her answer in the status column … Somi read it as her result".
  - **Connection tests stay strict:** their code must still be in result, with status `completed`.
  - **Unchanged rules:** the result is still untrusted text; course dates still go through the one-line parser.
- **Rows already stopped** on "unrecognized status" finish on "Check again".
- **The row's rule is clearer:** "the status column gets only one word … Your answer … goes in the result column, never in status".
- **Label:** the chat's live line says "Needs your OK" only for approval requests. Questions and checks say "Needs you".
- **Follow-up duplicates:** follow-up chat messages about a running task were planned as new Sera lookups (two extra rows and iMessages). Fixed in D-072.

## D-072 — A follow-up never re-sends a request that's still running (live finding)
**Date:** 2026-12-05 · **Status:** accepted (user request).

- **Observed:** while a MATH 208 lookup was open, "on sheets it shows sera already did the task?" and "it does not to be verified" were each planned by the model as "I'll have Sera look it up again". That made rows 60 and 61, each with its own iMessage. The planner wasn't told what was running, and no code checked for repeats.
- **Code guard** (`withoutDuplicates` in the engine, `sameRequest` in `src/agents/duplicates.ts`):
  - **What counts as a repeat:** before tasks are created, a planned Sera/Seori request that matches an open, non-routine task for the **same construct** is dropped. "Matches" means the same numbers (course numbers, midterm 1 vs 2, HW7) and at least 60% of the meaningful words in common.
  - **No new effects:** no task, row or doorbell is created.
  - **Reply:** code writes it ("Sera is already working on that (…, waiting for the result). I didn't send her a second request. Say "check again" if you want a new lookup."). The existing task's activity notes the follow-up.
  - **Mixed turns:** other steps in the same turn still go out, and only the dropped step's status line is replaced.
- **Asking again still works:** "again", "recheck", "redo", "rerun", "one more time" or "fresh look" in the user's message lets the repeat through. A finished request can always be asked again.
- **The planner is told:** the user's message is prefixed with a code-written note listing up to 5 open Sera/Seori tasks (title and plain status; no IDs; redacted like all turns). The plan prompt says not to plan them again.
- **Not covered:** routine children (they have their own parent), course date → calendar workflows, and desktop actions.

## D-073 — Settings grouped behind a navigation bar
**Date:** 2026-12-05 · **Status:** accepted (user request).

- **Layout:** Settings now has a sticky bar with seven groups, and only the chosen group's sections show:
  - **General:** Character, shortcut, time zone.
  - **Connections:** Mode, connection status, Model (Claude key and budget), Google account.
  - **Sera & Seori:** Muse bridge, Instinct doorbell, Seori's calendar, heads-ups.
  - **Voice.**
  - **Automation:** Approvals, Routing, Routines.
  - **Desktop:** Desktop, Spotify.
  - **Data & privacy:** Setup and data, Privacy.
- **Approvals moved:** "Run tasks without asking me" and "Ask before" moved out of the Model section into their own Approvals section. They apply to every agent task, not only model-planned ones.
- **Navigation:**
  - The chat window remembers the chosen group across tab switches.
  - The Agents tab's settings link opens Sera & Seori, and the shortcut warning opens General.
  - The bar is a WAI-ARIA tablist (arrow keys move between groups).
- **Not changed:** no setting was added, removed or renamed. In-app text that says "Settings → Model", "Settings → Muse bridge" and so on still names the section heading, now one click deeper.

## D-074 — Focus guard: site limits, nagging and a blocking screen (M9)
**Date:** 2026-12-05 · **Status:** accepted (user-scoped milestone).

- **Scope:** nag plus blocking screen only. No strict mode and no browser extension.
- **Later option (not built): strict mode.** Somi would close the blocked tab itself after the blocking screen has been ignored for a while. It would reuse the Close tab script (re-read, then close only an unchanged URL). Left out because closing a tab without the user's click is a step up in Apple Events control, and the user scoped M9 to nag + screen.
- **Where the code lives:**
  - The runtime (`src/runtime/focus-guard.ts`, the only DB writer) owns rules, the session, usage, escalation and unlocks.
  - Main (`src/main/focus/monitor.ts`) only observes and acts: frontmost app, active tab, idle state, bubble, speech, blocking window. It sends one observation per tick (`focus.observe`) and gets back a directive (`{bubble, speak, block}`). No model loop.
- **How the site is known:**
  - **Frontmost app:** `/usr/bin/lsappinfo front`, then `lsappinfo info -only bundleid -only pid`. No Accessibility permission. About 5 ms per pair.
  - **The tab:** read with one fixed AppleScript per browser (`src/main/focus/browsers.ts`), run with execFile. No script text is built at run time. The only run-time value, the URL a Close tab must still match, is passed as argv.
  - **Polling:** every 5 s, or every 1 s while the blocking screen is up. Only while an enabled rule or a session exists (`FocusView.active`). Never in a desktop dry run (the e2e tests) or off macOS.
  - **Not counted:** idle over 60 s (`powerMonitor.getSystemIdleState(60)`), a locked screen, or sleep. A gap of more than 10 s between observations adds at most 10 s.
- **Browsers:**
  - **Chrome:** verified live on this Mac (2026-12-05). Reading the URL, private mode and window bounds works in both a normal and an incognito window. Close tab closes a matching tab and refuses one whose URL changed.
  - **Brave:** same Chromium scripting dictionary (checked against Chrome's sdef), not run live.
  - **Edge, Vivaldi and Arc:** not installed here. Community scripts document `URL of active tab of front window`. Mode and bounds are wrapped in `try`. Without bounds, the blocking screen covers the display under the pointer.
  - **Firefox and Safari:** listed as "not supported".
- **CPU (measured on this Mac):**
  - One osascript read costs about 49 ms of CPU (10 runs: 0.35 s user + 0.14 s sys) and about 200 ms wall time.
  - At 5 s ticks that's roughly 1% of one core, only while a supported browser is in front with a rule on. During a blocking screen (1 s ticks) it's about 5%.
  - Judged not noticeable, so spawn-per-check stays. A long-running osascript/JXA process is the fallback if that changes.
- **Rules and storage (migration 0008):**
  - **Matching:** host = domain or ends in "." + domain, plus an optional path prefix matched at a segment boundary. Input is normalized: no scheme, "www." or trailing slash, lowercased.
  - **Usage:** seconds per *rule site* per local day. Only sites with a rule are counted, which is narrower than "per domain" and more private. Kept 30 days.
  - **Unlocks:** "5 more minutes" and "for school" are stored by day, with the reason. No time of day.
  - **Never stored:** URLs, titles or visit times.
  - **The local day:** computed from the wall clock in the preferences' time zone, so DST days work.
  - **Schedules:** a range whose end is before its start runs past midnight and belongs to the day it starts.
- **Focus sessions only tighten:**
  - Code (`looseningReason`) refuses removing or turning off an enabled rule, raising a limit, and shortening a schedule (checked minute by minute). It also refuses allowing more snoozes and ending the session early.
  - Adding rules, lowering limits, widening schedules and extending the session are allowed. Extending merges sites and keeps the later end.
  - So `end_session` is always refused while a session runs; it only explains.
  - Settings and the planner share one path (`FocusGuard.apply`). Delete all Somi data still removes everything.
- **Escalation:**
  - **Stages:** a bubble 5 min before a daily limit (once per site per day). At the limit, on an always-blocked site or during a schedule or session: a bubble, plus a spoken line at most once per 10 min. Still there 30 s later: the blocking screen.
  - **Deviation:** leaving and coming back within 60 s continues the same episode, so flipping tabs doesn't buy a fresh 30 s each time. Re-entering later starts at stage 2 as specified.
  - **"Nothing while Somi is Hidden":** read as no bubble, no speech and no blocking screen. Usage still counts.
  - **Private windows:** count toward totals and are blocked, but create no "Blocked <site>" activity entry.
- **Blocking screen:**
  - **The window:** frameless, transparent and non-focusable, at the `screen-saver` level, with `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true})`. It sits at the front window's AppleScript bounds; those coordinates match Electron's: a Chrome window on a display above the main one reported y = −1050.
  - **Typing a reason:** makes it focusable until it loses focus. While it has focus, the monitor holds its state.
  - **Close tab:** re-reads the URL and checks it against the blocked site in main. The script then closes the active tab only if its URL still equals argv, compared case-sensitively.
  - **Unlocks:** "5 more minutes" is 2 per site per day by default (0–5 in Settings). "For school" takes a reason of at most 200 characters, unlocks for 15 minutes, and appears in the weekly summary.
- **Lines:**
  - **Pre-written:** 30 code-owned lines per stage with {site}, {minutes} and {deadline}. A line is used only when its slots have values, and never the same one twice in a row.
  - **{deadline}:** the nearest upcoming course date Somi validated, or a heads-up whose time starts with a date. Title and day only.
  - **"Write fresh lines with Claude"** (off by default): used for stage 2 and 3 only, through the existing broker with effort low (purpose `focus_line`). It sends only the site's first label (e.g. "youtube"), minutes and the deadline title. The reply must be one line of at most 160 characters with no links or markup; otherwise, after a 4 s timeout, or on an error, a pre-written line is used.
  - **Speech:** goes through the existing ElevenLabs queue with its own toggle, "Speak scoldings aloud" (on by default).
- **Weekly summary:** Sunday from 18:00 local, once, on the first check after that. It shows each site's total for the last 7 days, the change from the 7 before, and the "for school" reasons. It's a bubble and is also kept as a chat message, since a bubble disappears.
- **Planner:**
  - **Capability:** `desktop focus_rule` (tier AUTO). The instruction is parsed by code; unknown keys or values are refused.
  - **Checked before the reply:** the reply's status line is written only after a dry run (`precheck`, a SAVEPOINT rolled back), so the reply never promises a change code will refuse. The step applies it, and the session lock is checked again there.
  - **Routing:** the persona has a routing line, and the table gets `block <site>`, `limit <site>`, `focus session`, `focus mode` → desktop. A `focus_rule` step is never re-routed by the table, because focus requests name sites the table maps to agents ("no more instagram" would otherwise become a Seori lookup).
- **Privacy:** activity entries say "Blocked <site>". Diagnostics carry rule counts, polling and per-browser permission state only: no domains, usage or reasons. The Apple Events usage string now names browsers (and Spotify, which it had missed).

## D-075 — Bank viewing is a normal read; money actions always ask (overrides D-051 for money actions only)
**Date:** 2026-12-05 · **Status:** accepted (user-scoped, M10 Part B). The user connected Instinct (Sera) to their bank account.

- **Bank viewing is a read:**
  - Sera's scope (persona WHO, routing line, capability descriptions) now includes the user's bank account: balances, transactions, statements, recent charges, deposits and bills due.
  - PLAN_SYSTEM says viewing them is `instinct read`, effect "read". It's AUTO under "important" and "never"; "every agent task" still asks, as designed.
- **Routing table → Sera:** bank, banking, balance, statement, transactions, savings, credit card, charges, deposit, spending, and **"checking account"**.
  - Deviation: "checking account" replaces plain "checking". On its own, "checking" would route requests like "what's worth checking out in Seattle" to Sera. "What's my checking balance" still matches through "balance".
  - None of these words is a Seori word.
  - The table only reaches users who haven't saved their own routing rules; others get it with Settings → Routing → Reset to defaults. This Mac has no saved rules.
- **Money actions always ask:** a Sera/Seori step that changes something (capability `act`, or effect write_own or write_external) is ASK in every mode when its instruction or the user's message mentions money (`src/shared/money.ts`).
  - Money words: transfer, send money, pay, payment, bill pay, Zelle, Venmo, wire, withdraw, buy, sell, trade, open/close an account, plus Spanish equivalents.
  - Enforced three times:
    1. The planner gives such a task no grant (`buildStep`).
    2. The approval step ignores "Ask before: never" for it.
    3. It accepts only a `user_approval` grant on that very task, so policy or app-wide grants don't count (`checkGrant` userApprovalOnly; the task's scope carries `money`).
- **Mislabelled reads:** a "read" step whose instruction is a money command is changed to `act` + write_external and asks. Its row then has no read-only clause.
  - A money command is an imperative that starts with a money verb, after lead-ins such as "please", "can you", "ask Sera to" or "log in to the bank and". A clause that starts that way also counts ("…; then pay my rent").
  - Questions and listings stay reads: "show my payments", "what did I pay for X", "how much did I transfer last month".
- **Approval card:** headed "Money action, always asks". Its text starts "Money action, always asks. Amount: $20. To: Alex." when the amount and destination are stated; they're read from the step's instruction, else the user's message.
- **Retries:** reconcile-before-retry is unchanged, so an uncertain money row is never resent on its own.
- **Routines:** a money step can't be saved (form and runtime). A routine saved earlier with one still loads (the check isn't in the stored schema), and that step is refused at run time.
- **No numbers in the sheet:** Sera's rows about a bank, card, balance, statement, payments, deposits, charges, transfers or spending get: "Never write account numbers, routing numbers, card numbers, passwords or one-time codes in the sheet. Give amounts, dates and merchant names only." The word list is broader than the spec's (bank, card, balance, statement), because "show my payments this month" names none of those; the sentence does no harm elsewhere.
- **Known over-asking:** the change-step check is literal. A Seori calendar event titled "Pay rent" also asks, even under "never".

## D-076 — Sticky reply language
**Date:** 2026-12-05 · **Status:** accepted (user-scoped, M10 Part A).

- **What it does:** Somi replies, in text and speech, in the language the user last spoke or typed, and keeps it until the user clearly uses another.
  - **State:** `preferences.language = { current, lock }`. `current` is a primary language subtag, default "en". `lock` is "Always reply in".
  - **Settings → Voice:** shows "Replying in: <language> (auto | always)", with Reset to English and the lock.
- **Voice:**
  - Scribe's response fields `language_code` and `language_probability` were checked in the docs on 2026-12-05. The docs show both "eng" and "en", so both are normalized.
  - Somi never sends a language to Speech to Text.
  - It switches only at confidence ≥ 0.8 and a different language.
  - Main remembers the last transcript and attaches its language to the chat message only when the text is exactly that transcript, so an edited transcript counts as typed.
  - The decision is made before planning, so the first reply is already in the new language.
- **Typed:**
  - `user_language` was added to PlannerWire (required on the wire, optional in the re-validation): a BCP-47 code, or "unclear" for under 3 words, names, URLs, emoji or mixed text.
  - Code switches only on a clear, different value. On voice turns the model's value is ignored, because Speech to Text decides.
- **How the model gets the language:**
  - As `<reply_language>xx</reply_language>` with the user turn: just before the message, after Somi's "already running" note.
  - It's also the first line of the phrasing, routine-summary and focus-line requests.
- **Prompt wording:**
  - Every system prompt (PLAN, PHRASE, SUMMARY, FOCUS_LINE) holds the fixed sentence "Write the reply in the language given in <reply_language>." and no language value.
  - **Deviation:** PLAN_SYSTEM adds one more fixed sentence: "If <reply_language> is not marked fixed and user_language is clear and different from it, write the reply in user_language instead." Without it, the turn where the user switches by typing would be answered in the old language, because detection and the reply come from the same call. The tag says `fixed="true"` for the lock and for voice turns, so neither can be flipped by the model.
- **Stays English:**
  - Every Sera/Seori request row ends "Reply in English." (connection tests excepted).
  - PLAN_SYSTEM tells the model to write step instructions in English.
  - Code-written status lines, cards, routing keywords and routine triggers are untouched.
- **Speech:**
  - **Model choice:** a code-owned table of languages per speech model, from the models page on 2026-12-05. Multilingual v2 has 29 languages, and Flash v2.5 has those plus hu, no and vi. For v4 Turbo, documented only as "90+", Somi counts the listed v3 languages plus Flash's.
  - **Order:** the user's model if it speaks the reply language, else Flash v2.5, then Multilingual v2 (clones are trained on both, D-059), then v4 Turbo.
  - **No model speaks it:** the reply is shown as text only, and the voice status says so once per language.
  - TTS's `language_code` isn't sent (Multilingual v2 doesn't support it). The Settings preview always uses the user's own model.
- **Known limits:**
  - Code-written English lines are spoken with the reply-language model; multilingual models also speak English.
  - Speech uses the language at the time it is spoken, so a reply queued just before a switch may be voiced with the new language's model.
