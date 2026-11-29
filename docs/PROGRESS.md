# Project Somi — Progress

Host used so far: macOS 26.6 (Apple silicon, arm64), Node 26.12.0, npm 11.20.0.

| Milestone | Status |
| --- | --- |
| M0 — Repository, contracts, fixtures | complete |
| M1 — macOS shell and companion | complete (manual Mac checks listed below are still pending) |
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
- No commits have been made yet. All work is uncommitted in the working tree on `main`, which has no commits.

### Exact next action
Run the 8 manual macOS checks above (`npm run demo`) and record results here. Then start **M2 — Live planning and specialist routing**: add the `ModelProvider` interface with the deterministic provider (wrapping `src/agents/demo-planner.ts`), check current official SDK docs before choosing the live adapter, and add Keychain-backed credential storage in main.
