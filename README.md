# Project Somi — Coding Handoff

## Running Somi (M0 + M1 implemented)

Requirements: macOS (Apple silicon tested), Node ≥ 24 (`.nvmrc`), npm.

```sh
npm ci              # installs deps; postinstall downloads the Electron binary
npm run demo        # build + launch in demo mode (no credentials, no provider requests)
npm run dev         # electron-vite dev server with hot reload (also demo mode)
npm run typecheck   # tsc for main/runtime/tests and renderer
npm run lint        # eslint (renderer is barred from Node/Electron imports)
npm test            # unit + integration tests (no GUI, no network)
npm run test:e2e    # builds, then drives the real Electron app with Playwright (opens windows)
npm run build       # production bundles into out/
```

Try “Show a demo exam task”, “Help”, “Open example.com”, or “Open Calendar” in chat. Somi stays in the menu bar when the chat window is closed. Use the menu bar's **Quit Somi** to stop it.

Environment overrides: `SOMI_DATA_DIR` (isolated data dir), `SOMI_DESKTOP_DRY_RUN=1` (record URL/app opens without launching), `SOMI_CONFIG` (config path). Copy `config/somi.example.json` to `config/somi.local.json` for local, non-secret settings. Status and next steps: docs/PROGRESS.md.

---

This package is a design and implementation brief, not a working application. It gives Codex and Claude Code the same requirements, architecture, constraints, and milestones.

## Files

| File | Purpose |
| --- | --- |
| SOMI_DESIGN.md | Product behavior, architecture, contracts, persistence, permissions, and acceptance criteria |
| IMPLEMENTATION_PLAN.md | Ordered milestones M0–M7 with concrete completion checks |
| AGENTS.md | Shared coding-agent instructions |
| CLAUDE.md | Claude Code entry point referencing AGENTS.md |
| README.md | Setup instructions and copy-paste prompts |

## Use with a new repository

Extract these five files into the repository root, so AGENTS.md and CLAUDE.md are at the top level. Open that folder in Codex or Claude Code. The instruction files provide context; enforcement still belongs in code, tests, and the tool's own permission settings.

If the repository already contains instructions, merge these requirements into the existing files without overwriting unrelated rules. Preserve the latest user instructions and existing work.

Use one coding agent at a time on the same checkout. To switch tools, finish the current change and have the next tool read the progress and decision records. Separate worktrees are appropriate only if you deliberately coordinate simultaneous work.

## Initial prompt — paste into either coding tool

```text
Build the first working version of Project Somi from the documents in this repository.

Read AGENTS.md, SOMI_DESIGN.md, and IMPLEMENTATION_PLAN.md in full. Inspect the
existing repository before changing anything. If present, read CLAUDE.md,
docs/DECISIONS.md, docs/PROGRESS.md, and docs/INTEGRATIONS.md as well.

Implement M0 and M1 only. Produce a runnable Electron + React + TypeScript
desktop shell with a companion, chat, menu bar, task list, persisted state,
and deterministic demo mode. This is a macOS-first app. On another host,
implement portable pieces and clearly identify unrun macOS checks.

Proceed with routine implementation decisions and record meaningful choices.
Do not train a model, invent APIs for Instinct/Muse/Ed, make real external
posts, or require live credentials for the demo. Keep unavailable features
truthful. Do not expand into later milestones just to fill out the UI.

Run the milestone's applicable checks and fix failures. Update progress and
decision records. Finish with the commands to run the app, what works,
what was actually tested, what remains unverified, and the next milestone.
```

## Continue with the next milestone

```text
Continue Project Somi using the current repository as authoritative.
Read AGENTS.md, SOMI_DESIGN.md, IMPLEMENTATION_PLAN.md, and the current
progress, decision, and integration records. Inspect the implementation.

Complete the next incomplete milestone and its applicable acceptance checks.
Preserve working behavior. If a dependency is blocked, document the exact
blocker and continue independent work within this milestone. Do not mark a
mock integration as live or claim unexecuted checks passed. Update the
handoff records when done. Respect already-granted authorization, and obtain
missing credentials or approval only when a concrete dependent action needs it.
```

## Switch from Codex to Claude Code, or back

```text
Take over Project Somi from the current checkout. First read the repository
instructions and design, then docs/PROGRESS.md, docs/DECISIONS.md, and
docs/INTEGRATIONS.md. Inspect the code and working-tree changes before editing.
Resume the active milestone without rewriting working components or repeating
completed work. Explain any material inconsistency you find and resolve it
using the latest user direction. Record checks and the next action before
ending the session.
```

## Important baseline

Somi is its own application and personality, powered by an existing model API.
Its specialists can initially be logical workers using that same model.
Instinct and Muse are desired external workers, not verified dependencies.
The prototype is useful even if either product lacks a supported inbound API.

Local tasks pause while the Mac sleeps or the application is quit. Monitoring
that continues while the laptop is off requires a later always-on service.

Instruction-file references:

- Codex AGENTS.md: https://developers.openai.com/codex/guides/agents-md
- Claude Code project instructions and imports: https://code.claude.com/docs/en/memory

## License

MIT, see [LICENSE](LICENSE). The "Hey Somi" keyword model in `resources/wake/` is third-party and keeps its own Apache License 2.0 (see `resources/wake/README.md`). Character art is not part of this repository.
