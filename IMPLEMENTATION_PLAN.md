# Project Somi — Implementation Plan

## Delivery rules

Work sequentially through runnable milestones. The initial handoff authorizes M0 and M1; later milestones are ready to be requested individually. Research may identify future blockers without blocking the shell. No actual implementation is included in this planning package; all milestones start pending.

Document each milestone in docs/PROGRESS.md as pending, in_progress, blocked, or complete. A milestone is complete only after its applicable acceptance checks pass, with unrun Mac/live checks identified separately. Do not silently downgrade acceptance checks to achieve completion.

## M0 — Repository, contracts, and fixtures

Deliver:

- Inspect the repo; preserve existing files and reconcile existing instructions before adding this layout.
- Establish compatible Electron/React/TypeScript/Vite tooling, one npm package, and a lockfile. Record the required Node version.
- Add the documented development, demo, typecheck, lint, test, and build commands.
- Add validated shared schemas, connection modes, a fixture adapter, and task/event identifiers.
- Add docs/DECISIONS.md, docs/PROGRESS.md and docs/INTEGRATIONS.md.
- Add ignored local configuration paths and an example config with placeholder values only.
- Record Instinct, Muse, and Ed access as unverified. No live networking in demo mode.

Acceptance:

- Clean install, typecheck, lint, and tests pass on the available host.
- At least one deterministic task fixture returns the same structured output on every run.
- Invalid IPC/job payloads are rejected in a meaningful boundary test.
- Missing credentials do not prevent the demo from running.

## M1 — macOS application shell and companion

Deliver:

- Menu bar, chat window, compact task list, settings view, companion window.
- Companion/Compact/Hidden controls and a configurable global shortcut.
- Original placeholder portrait or vector animation, tied to actual demo task states.
- SQLite migrations, persistent messages/tasks/preferences, and isolated test data paths.
- Basic task runtime outside the renderer, with a deterministic demo request such as “Show a demo exam task.”
- A labeled demo receipt and an explicit “Demo mode — no external actions” indicator.
- Allowlisted URL/app tools implemented only to the extent supported by the current host; verify actual Mac launches on a Mac.

Acceptance:

- `npm run demo` launches the application without credentials; no provider requests occur.
- A chat message and resulting task survive full application restart.
- Hiding the companion or closing chat preserves task execution and menu bar access.
- Quit ends local monitoring and restart resumes saved pending demo work.
- Shortcut-registration failure is visible and recoverable.
- Build output is produced on the supported host. Mac window/focus/launch checks remain explicitly pending until exercised on macOS.

Boundary: M1 does not require live AI, microphone access, real Ed access, or Google authentication. Do not build fake working controls for unavailable features; mark them unavailable with a reason or omit them until their milestone.

## Bridge milestones (user-requested, outside the M-order)

The Muse email/Sheets bridge (SOMI_DESIGN.md §4a) was implemented after M1 at the user's request. The Instinct bridge builds on it.

### Instinct bridge (manual doorbell)

Prerequisite: the Muse bridge. Scope: Muse and Instinct only; no voice, live model planner, or Ed-to-calendar extraction.

Deliver:

- Reuse the Muse bridge for Instinct: same sheet and columns, `assigned_to = "instinct"`. Generalize only the assignee, label, and wake mechanism; no forked adapter.
- Manual doorbell: after the row is written and verified, the task shows the exact wake message with Copy, plus "I sent it", which starts polling. No email or iMessage sending.
- "Test Instinct connection" (SOMI-ACK) and "Ask Sera to …", both behind the approval card.
- Row instruction rules: pending-only, Duo → `needs_input` "waiting for Duo", no passwords or Duo codes in the sheet.
- Connection shown as "Instinct (manual message + Google Sheet)" with a truthful mode and reason.

Acceptance:

- Typecheck, lint, test, and build pass. Tests (fake Google, no network) cover the approval gate, single row creation, "I sent it" → polling, Duo `needs_input`, wrong assignee, restart while waiting, and expiry without re-dispatch. Existing Muse tests still pass.
- The live-mode-without-credentials e2e test stays truthful. Nothing is resent automatically.
- A manual live-test procedure is documented (docs/INSTINCT_BRIDGE_SETUP.md). The live test is run by the user.

### Instinct automatic doorbell (iMessage from this Mac)

Prerequisite: the Instinct bridge (manual doorbell).

Deliver:

- A main-process executor that sends exactly one iMessage through the Messages app's scripting `send` command: osascript via `execFile`, a fixed script, and the recipient and text as argv only. No interpolation into AppleScript, no shell.
- Recipient = Instinct's handle (phone number or Apple ID email), set and validated in Settings. Text = the existing wake template only.
- The approval card names the recipient and says the message is sent from the user's Messages account.
- Effect-journaled send with the never-resend rule. Success → polling. Error or timeout → uncertain → `waiting_user` with "it was sent", "send again" (explicit only), or "copy and send manually".
- Automation permission requested only on first send. Denied or not signed in → explain and fall back to the manual flow.
- The manual doorbell stays available as a setting. Demo mode and dry-run never send.

Acceptance:

- Typecheck, lint, test, build, and test:e2e pass. Tests (no real Messages) cover argv-only invocation and injection attempts, the approval gate, exactly one send, no resend after restart, error → `waiting_user`, permission denied → manual fallback, and demo/dry-run sending nothing. Existing Muse and Instinct tests still pass.
- A manual live-test procedure is documented. The user runs the live send.

## M2 — Live planning and specialist routing

Deliver:

- ModelProvider interface, deterministic provider, and one verified official live SDK adapter.
- User-configured provider/model; credentials kept outside the renderer and model context.
- Structured plans with capability lookup and validated tool inputs.
- Academic/calendar worker definitions, with results returning through the runtime.
- Permission grants, bounded model turns, cumulative usage tracking, and stop controls.

Acceptance:

- Unsupported capabilities produce a blocked/needs-input result.
- Invalid plans and malicious instructions inside source content cannot bypass tool validation or permission checks.
- Turn/token limits stop execution without infinite retries.
- Fixture tests need no API key; a live smoke check is reported separately when configured and authorized.

**As built (2026-12-02, user-scoped M2: "Live model planner and approval policy"):**
- Claude Haiku 5.5 through `@anthropic-ai/sdk` 1.16.0, brokered by main. No provider picker (D-041).
- `ModelProvider` with `DeterministicProvider` (demo mode, no key) and `ClaudeProvider` (live mode).
- A capability table and three-tier approval policy (SOMI_DESIGN.md §7a, D-042).
- Budgets and usage in Settings.
- Phrasing of finished agent results, with code-written evidence.
- Deferred to later milestones: academic/calendar worker definitions beyond the Muse/Instinct bridges (the Ed-to-calendar workflow, M5), and step chaining (each planned step is its own task).

## M3 — Google Calendar integration

> **Replaced (2026-12-02, D-026, D-046):** calendar events go through Seori (Muse) in the milestone "Course date → calendar" below. A direct Calendar API is not planned; the items here stay as background only.

Deliver:

- Desktop OAuth, secure credential persistence, disconnect/revoke flow, calendar selection.
- Event preview, create/get/update operations scoped to the task and selected calendar.
- Stable provider-valid event ID, action journal, and external receipt.
- Date/timezone validation and no guessed end time.

Acceptance:

- Against fixtures: expired credentials, permission denial, duplicate requests, timeouts, and DST boundaries behave correctly.
- A real authorized test creates exactly one event on the selected test calendar and returns its verified ID/link.
- Disconnect prevents later writes. A retry after uncertain provider success reconciles instead of duplicating.
- Do not auto-delete the test event unless cleanup was included in the test authorization.

## M4 — Academic integration feasibility and first adapter

> **Mostly superseded (2026-12-02, D-046):** Ed, Canvas and Gradescope are read through Sera (Instinct), signed in as the user ([Verified-user]), with read-only lookups. No direct Ed adapter is planned. Posting stays an ASK action through Instinct.

Deliver:

- Verify Ed authentication, course selection, source retrieval, posting, reply access, authority metadata, and supported polling limits.
- Record official sources or observed authorized behavior, implementation method, and limitations in docs/INTEGRATIONS.md.
- Implement only the supported operations. Use manual thread URL/reply input when required, clearly labeled.
- Investigate Instinct/Muse submission/status/result APIs independently; adapters remain disabled unless verified.

Acceptance:

- Unsupported actions remain unavailable with an accurate explanation.
- Fixture threads distinguish authoritative answers, unrelated comments, edits, duplicates, and malicious content.
- Live posting is claimed only after an explicitly authorized test on an appropriate course/test resource.
- If safe supported posting is unavailable, the manual bridge can complete its declared narrower flow; full automatic Ed support stays blocked.

## M5 — Durable Ed-to-calendar workflow

> **Covered for course dates (2026-12-02, D-046):** the milestone "Course date → calendar" delivers the lookup → validate → event chain with persisted steps, a workflow-to-event mapping, cancel and restart behavior, and DST-safe times. Posting a question on Ed and watching for a reply is not built; it would be a separate, later request.

Deliver:

- Persisted step dependencies, watch cursors, scheduled checks, deadlines, action receipts, and authorization scope.
- Authoritative reply extraction into ExamDetails and handoff to the calendar worker.
- Pause/resume/cancel, bounded backoff, startup/wake recovery, and uncertain-write reconciliation.
- Source links and calendar links in task completion.

Acceptance:

1. Start the fixture workflow, restart before the reply, deliver a reply, and create one simulated event.
2. Redeliver the reply and verify one effect.
3. Simulate a crash after external success but before local confirmation; reconcile without duplicate creation.
4. Leave duration missing or provide contradictory dates; show waiting_user and create nothing.
5. Pause/cancel before a late reply; verify no downstream event is created.
6. Revoke permission while waiting; block the resumed write.
7. Expire the watch; report no answer without publishing a follow-up.
8. Jump the clock across sleep/DST; process overdue work once and preserve intended event time.

Fixture acceptance can complete the engine milestone. The fully automatic live scenario remains blocked until both M3 and the necessary M4 operations have passed live checks.

## Course date → calendar (Sera finds it, Seori adds it) — built 2026-12-02

Replaces M3 per D-026, and covers the Ed/Canvas/Gradescope part of M4/M5 through Instinct. Scope: Muse and Instinct only.

Deliver (as built, D-046):
- One code-defined workflow capability, `course_date_to_calendar` (`course`, `item`, optional `calendar`), and planner routing to it.
- Sera's read-only lookup with a fixed answer line, parsed into `ExamDetails`/`Evidence`. Every validation problem waits for the user, with the raw answer shown as untrusted text.
- Seori's event built by code from validated fields only, with the D-026/T4 guards. A Google Calendar event link is required.
- Tiers: AUTO + NOTIFY for the saved calendar + an instructor/TA source + a known start; otherwise ASK with a preview. Grants are resource-scoped.
- Duplicate and date-change handling through a persisted `(course, item) → event` mapping and an update path.
- Restart and cancel between steps; a demo-mode version on fixtures.

Acceptance: the fixture and fake tests in `tests/unit/course-date.test.ts` and `tests/integration/course-calendar.test.ts`; typecheck, lint, test, build and test:e2e pass; a live run with a separate test calendar by the user (docs/CALENDAR_SETUP.md).

## M6 — Voice and companion polish

Deliver:

- SpeechProvider abstraction, push-to-talk, transcript, speech output, interrupt controls.
- Provider: ElevenLabs for both directions (user decision, D-055); push-to-talk only (D-056).
- Visible recording state and no default raw-audio retention by Somi.
- Shared voice/chat task pipeline and animation driven by actual audio/workflow events.
- Reduced motion, keyboard navigation, display reconnection, and full-screen behavior checks.

Acceptance:

- A voice request reaches the same task pipeline as equivalent typed input.
- Denied microphone access leaves chat usable.
- Stop interrupts playback. Cancelling an external task reports the actual cancellation outcome.
- No microphone capture starts while hidden unless explicitly requested by the user through an enabled feature.

## M7 — Personal distribution readiness

Deliver:

- Mac build/package instructions; signing/notarization when the user chooses distribution.
- Onboarding, connection status, local-runtime limitations, and permission explanations.
- Data deletion, disconnect flows, sanitized diagnostics, and manual regression checklist.
- Verified dependency versions and resource-usage measurements on the target Mac.

Acceptance:

- Clean installation and restart work on the target Mac.
- Unconfigured integrations are truthful and usable independently.
- No secrets appear in the renderer bundle or diagnostic exports.
- Signing/notarization status and untested hardware are accurately documented.

## Integration decision record template

For each attempted integration, record:

```text
Product / account type:
Required capability:
Official documentation or authorized observation:
Authentication mechanism:
Submit / status / result interface:
Cancellation and reconciliation behavior:
Permission and rate-limit constraints:
Test performed and observed result:
Status: verified-live / demo-only / manual / blocked / unsupported
Remaining blocker and next useful action:
```

Do not include credentials or private course content in this record.
