# Project Somi — Product and Technical Design

Version: 0.1 · Status: proposed implementation baseline · Target: macOS first

## 1. Purpose

Somi is a personal desktop AI companion that accepts voice or chat, coordinates specialist agents, operates selected applications, and resumes unfinished workflows. It appears as an optional on-screen character inspired by cyberpunk interfaces and the conversational usefulness of Jarvis.

Somi is an application powered by existing language models. Training or fine-tuning a new model is outside this project. Its identity comes from its interface, instructions, voice, and user-controlled memory.

This document is intended for Codex, Claude Code, and a human developer. Implement it incrementally using IMPLEMENTATION_PLAN.md. Proposed defaults are engineering decisions, not additional user requirements. Change them when implementation evidence warrants it and record the reason in docs/DECISIONS.md.

## 2. User requirements and proposed defaults

| Topic | User requirement | Proposed implementation default |
| --- | --- | --- |
| Platform | macOS first | Apple silicon development target; verify Intel separately if added |
| Interaction | Voice and chat | Chat first; push-to-talk voice through ElevenLabs (M6); optional "Hey Somi" wake word detected on this Mac (M8, D-068) |
| Appearance | Character can remain visible or be hidden | Draggable 2D holographic portrait, compact mode, menu bar fallback |
| Orchestration | Delegate to multiple agents, including Instinct and Muse | Capability-based adapter registry; built-in workers available independently |
| Computer access | Open browsers, apps, websites | Explicit URL and app-launch tools first; deeper UI control later |
| Delayed tasks | Continue after an external reply | SQLite-backed workflow state and scheduled watchers |
| First example | Ask on Ed when a midterm is, then add the answer to Google Calendar | One academic worker and one calendar worker with a structured handoff |
| Ownership | Personal project | Single-user, local-first prototype |

User-supplied products: https://app.instinct.com/workspace and https://muse.ai/.

## 3. Scope

### Prototype

- Menu bar application, chat window, global show/hide shortcut, companion window.
- Chat and task history survive restart.
- Deterministic demo mode works with no credentials and makes no external requests.
- One configurable live model provider, introduced after the shell works.
- Academic and calendar workers with separate scopes, potentially using the same model.
- Google Calendar event creation using authorized account access.
- An Ed reply-to-calendar workflow, initially with fixtures and later a verified access route.
- Pause, resume, cancel, action history, and clear blocked states.
- Voice input and output after the text workflow works.

### Later

- Supported external-agent delegation to Instinct or Muse.
- Broader Canvas and Gradescope integrations.
- Native UI automation, screen context shared on request, richer animation.
- Always-on remote watchers, cross-device operation, additional operating systems.
- MCP or A2A compatibility when an actual integration needs it.

### Out of scope initially

Training a model; universal autonomous computer control; screen recording; an always-on microphone except the opt-in, locally detected wake word (D-068); multi-user accounts; payments; automatic assignment submission; a plugin marketplace; a cloud deployment; a 3D character pipeline.

## 4. Integration reality and release gates

An assistant being able to use Google Calendar does not establish that Somi can invoke that assistant. An outbound connector and an inbound task API are different interfaces.

| Integration | Current design status | Implementation rule |
| --- | --- | --- |
| Instinct | No verified inbound API or email intake. **Sheet route verified by the user** (2026-12-01): when messaged by iMessage, Instinct opened the task sheet and completed a row. It signs in to Ed/Canvas/Gradescope as the user (UW NetID + Duo) | Use only the Instinct sheet bridge (§4b): Somi writes the row and wakes Instinct either manually (the user sends the wake message) or, if enabled, with one iMessage sent through the Messages app on this Mac. No Instinct API, no email to Instinct, never reads Messages |
| Muse | No verified inbound API. **Email + Google Sheet route verified by the user** (2026-11-28): Muse acts on email from the user's verified address, updates a sheet row, replies by email | Use only the email/Sheets bridge (§4a). Do not infer an API from connectors; no Muse API key, no browser automation |
| Google Calendar | Reached through Seori (Muse), per the user's decision D-026; Somi has no Calendar API scope | Course dates go through the §9 workflow: Somi validates, Seori creates or updates the event, and a Google Calendar event link in Seori's result is the proof. Live checks use a separate test calendar. |
| Ed | No Somi adapter; Sera (Instinct) reads it signed in as the user ([Verified-user]) | Reading goes through Sera's read-only lookups (§9). Posting stays an ASK action through Instinct; no direct Ed adapter |
| Canvas / Gradescope | Read through Sera (Instinct), signed in as the user | Same as Ed: read-only lookups through the Instinct bridge; any write is ASK |

Every adapter declares `demo`, `live`, `unconfigured`, or `unsupported`, plus a reason. Display that status in Connections. A demo adapter must never be presented as a live connection.

For an external agent, verify authentication, task submission, status retrieval, structured result extraction, cancellation behavior, permission handling, and whether it can actually complete the required action. An inability to cancel is a declared limitation, not necessarily a blocker; the UI must show it.

Use official interfaces where available. A user-assisted handoff may be offered as an explicitly manual path. Do not invent endpoints, scrape private APIs, or silently automate another assistant's chat interface to imply a supported integration.

## 4a. Muse email/Sheets bridge

Verified interface (user observation, 2026-11-28): Muse executes a task when the user's Muse-verified email address emails it, the task lives in a row of a private Google Sheet ("Somi Task Queue", columns `task_id | assigned_to | instruction | status | result | completed_at`), Muse updates that row, and Muse replies by email.

Somi implements this as a live adapter (`src/adapters/muse-bridge.ts`) with four steps on the existing task runtime:

1. **Approve.** Preparing a task (`Test Muse connection` or `Ask Muse to …`) freezes the scope: task ID, instruction, spreadsheet, tab, Muse address, and sender address. Nothing is written until the user approves; approval creates a task-scoped grant covering `muse.create_row` and `muse.send_email`.
2. **Create row.** This is an effect-journaled write. Somi checks the header, refuses if a row with the task ID already exists, then appends `[task_id, "muse", instruction, "pending", "", ""]` with `valueInputOption=RAW`, so no formulas are evaluated. It verifies the row by reading it back. An uncertain outcome (timeout, network error, 5xx) is reconciled by searching column A for the unique task ID before any retry.
3. **Send email.** This is an effect-journaled write via Gmail `users.messages.send`, from the connected account, which must equal the configured Muse-verified address. The email carries the task ID, a link to the row, and the reply protocol. With only `gmail.send` access, a sent message cannot be looked up, so an uncertain send becomes `waiting_user`. The user can confirm it reached Sent, explicitly send again, or cancel. Somi never resends on its own.
4. **Await result.** Somi reads that exact row on a schedule (every 10 s for the first 3 minutes after the agent is woken, then the configured interval, default 60 s; ±10% jitter; 30–3600 s), with no model calls. If the task ID is no longer in that row, it searches by task ID. Validation:
   - `task_id` must match exactly.
   - `assigned_to` must still be `muse`.
   - `status` maps to waiting / completed / failed / needs_input; an unknown status becomes `waiting_user` rather than a guess.
   - `completed` requires a non-empty result. For a connection test, the result must contain the one-time `SOMI-ACK-…` code.
   - Transient read errors keep waiting.
   - Expiry (default 24 h) fails the task without resending.

The result is shown as untrusted text and persisted in the task output. Restart resumes pending checks from the persisted schedule.

Credentials: Google OAuth for an installed app (loopback `127.0.0.1` + PKCE + state). Scopes are `openid email spreadsheets gmail.send`; no mail reading and no Calendar. Tokens and the OAuth client are encrypted with Electron `safeStorage`, whose key is held in the macOS Keychain. They are stored only in the main process. The runtime never touches the network; main brokers a fixed set of validated Google operations. Demo mode refuses all of them.

## 4b. Instinct sheet bridge (manual doorbell)

Verified (user, 2026-12-01): the user reaches Instinct by iMessage. Instinct signs in to Ed, Canvas, and Gradescope as the user (UW NetID + Duo) and can operate Muse's website. A hand test showed that Instinct, when messaged, opens the task sheet and updates a row. Unverified: Instinct email intake (Instinct uses the user's Gmail and has no inbox of its own), any inbound API, and recurring checks.

Somi reuses the Muse bridge (§4a) with the same adapter, sheet, and columns. Only the assignee, the label, and how the agent is woken differ:

1. **Approve.** `Test Instinct connection`, `Ask Sera to …`, or `Ask Instinct to …` freezes the scope: task ID, instruction, spreadsheet, and tab. There are no email addresses. Approval grants only `muse.create_row`.
2. **Create row.** Same effect-journaled write as Muse, with `assigned_to = "instinct"`. The row's instruction carries the rules, because Instinct gets no email: do nothing unless status is `pending`; set `in_progress` on start; change only this row; Somi reads only the row, so ask questions there as `needs_input`, never in chat; on a Duo block set `needs_input` with "waiting for Duo"; never write passwords, Duo codes, or other secrets; for real tasks only (not connection tests), check the live site now rather than reuse earlier results, and include the check time; finish with completed / failed / needs_input and `completed_at`.
3. **Manual doorbell** (`bridge.manual_wake`, an engine step). The task shows the exact wake message — `Somi task <id>. Row: <link> — follow the instruction in that row. Somi reads only that row, not replies here: if anything is unclear, set status to needs_input and write your question in result.` — with a Copy button. The user sends it to Instinct themselves and chooses **I sent it**. Somi sends nothing to Instinct and does not poll before that choice. The step never repeats on its own.
4. **Await result.** Same polling and validation as Muse. `assigned_to` must be `instinct`. Expiry counts from "I sent it". A `needs_input` row that mentions Duo becomes "Sera is waiting for Duo — approve it on your phone" without echoing the row text, and the user's "I approved Duo — keep checking" resumes polling.

**Automatic doorbell (the default since D-066, Settings → Instinct doorbell → iMessage from this Mac; it needs Instinct's handle, and without one step 3 stays manual).** Step 3 becomes `bridge.send_imessage`, an effect-journaled write on the same adapter:
- The approval card names the recipient handle and says the message goes from the user's Messages account. The grant covers `muse.create_row` and `bridge.send_imessage`. The handle is frozen in the scope; a change after approval blocks the send.
- Main runs `/usr/bin/osascript` with `execFile` (no shell). The AppleScript is a fixed constant (`on run argv`); the handle and text are argv only. Main revalidates both: the handle must be a normalized phone number or email address, and the text must match the wake template exactly. Nothing model- or user-generated is sent.
- The script checks preconditions before `send`: an enabled, connected iMessage account, and a resolvable participant. Errors there (Automation denied −1743, not signed in, unknown handle), plus dry-run (`SOMI_DESKTOP_DRY_RUN`), demo mode, and non-macOS hosts, mean nothing was sent. The task falls back to the manual doorbell with the reason.
- Success means Messages accepted the send; delivery is not confirmed. Polling starts. Any error at or after `send`, a timeout (90 s, to allow for the first-send Automation prompt), or a missing answer is uncertain. The task goes to `waiting_user` with "It was sent — start checking", "It was not sent — send again" (explicit only), or "Copy and send manually". Somi never resends on its own, including after a restart.
- macOS asks for Automation permission on the first actual send. Somi never reads the Messages database; the sheet is the only reply channel.

Somi never stores, requests, or relays the user's NetID password or Duo codes. Results are untrusted text. Connections shows "Instinct (manual message + Google Sheet)" or "Instinct (iMessage + Google Sheet)": `unconfigured` in demo mode, without a sheet, or (automatic) without a handle; otherwise `live`, with a reason stating how waking works. Live test procedure: docs/INSTINCT_BRIDGE_SETUP.md.

**Heads-ups tab (D-052).** Verified by the user (2026-12-02): when Instinct texts a heads-up, it also appends a row to a "Heads-ups" tab of the task sheet (`time | title | details | source`). Somi shows each new one as a Sera speech bubble without the user relaying it:
- **A standing read-only watch** in the task runtime, not a task. It reads the tab through the Google broker every 60 s in live mode and never writes to the tab. After sleep or a relaunch it checks once, without replaying missed checks. Read errors back off (2 min doubling to 15 min, or Retry-After) and show only as a status line in Settings. A wrong header pauses it, with a clear error, until the settings change.
- **Dedupe by content hash** (time, title, details, source), never by row number, so reordering or deleting rows never re-shows anything and an edited row counts as new.
  - The first check after turning it on records existing rows silently.
  - After that, a row gets a bubble only if its time is within 24 h. A row with no readable time gets one only while Somi has been watching continuously. Everything else is listed without a bubble.
- **Display:** one Sera bubble at a time (queued, never stacked) through the callout window. It never takes focus, and Hidden mode shows none. A chat line reads "SERA HEADS-UP · UNTRUSTED TEXT"; it's a timeline item, not a chat message, so it never reaches the model. The agents board lists them too.
- **Safety:** fields are capped (time 40, title 120, details 600, source 500 characters), and the source shows only if it's https. A field that looks like a password or code shows "Hidden: looked like a code". Heads-up text never creates tasks, steps, grants or model calls.
- **Demo mode** shows one fixture heads-up labeled DEMO and makes no network calls. Settings has an on/off switch (off by default), the tab name (default "Heads-ups"), and "Check tab".

## 5. Experience and visual design

Somi speaks calmly and briefly, explains blocked actions plainly, and reports completion only after verification. Its character animation represents real application state.

### Windows

1. **Companion:** small, draggable, optionally always on top; click opens chat. Start with an original vector or sprite portrait, subtle cyan light, amber attention indicators, and a transparent background. Respect reduced-motion settings.
2. **Chat:** conversation, microphone button, transcript, attachment/context controls added only when supported, and an interrupt/stop button.
3. **Tasks:** active and completed tasks, current step, owner, last check, next check, source links, and pause/cancel controls. This may initially be a tab within chat.
4. **Connections and settings:** adapter status, connected account, selected calendar, display mode, voice settings, permissions, and model configuration.

Display modes are Companion, Compact, and Hidden. Hidden leaves the menu bar and shortcut available. Hiding the character must not pause a task. Closing the chat hides it; explicit Quit terminates the local runtime after saving state. Explain this behavior in onboarding and settings.

Suggested shortcut: Command+Shift+Space, configurable and checked for registration failure. Do not steal application focus whenever a background task changes state. Respect full-screen and multiple-display behavior; restore windows to a visible display after unplugging a monitor.

Character states: idle, listening, planning, working, waiting, needs-input, error, speaking. Long external waits use a quiet waiting state, not an endless thinking animation. State changes derive from workflow and audio events rather than arbitrary timers. One exception, by request: the "done" face for a finished task the user hasn't opened goes back to calm after 10 s (D-064).

## 6. Architecture

Use Electron, React, and TypeScript for the initial application. Use an isolated Node-capable worker process for the task runtime. SQLite holds durable application data. Keep the first implementation within one repository; do not add microservices or an orchestration framework by default.

```mermaid
flowchart TD
    UI["Character, chat, voice"] --> MAIN["Electron main and validated IPC"]
    MAIN --> CORE["Task runtime"]
    CORE <--> DB["SQLite and action journal"]
    CORE --> PLAN["Planner and capability router"]
    PLAN --> ACAD["Academic worker"]
    PLAN --> CAL["Calendar worker"]
    ACAD --> GATE["Permission and execution gate"]
    CAL --> GATE
    GATE --> ADAPT["Live or demo adapters"]
    ADAPT --> CORE
    MAIN --> LOCAL["Allowlisted local app and URL tools"]
    GATE --> MAIN
```

Responsibilities:

- **Renderer:** presentation and user input only. No Node integration, secrets, direct database access, arbitrary filesystem access, or direct external writes.
- **Main:** windows, menu bar, shortcut, notifications, credential broker, typed local desktop executors, validated IPC.
- **Task runtime:** single owner of database mutations, planning, agent routing, permission checks, durable jobs, and action reconciliation. Main exposes private credential access only to trusted adapters, never the renderer or model.
- **Model provider:** proposes structured plans and tool requests. It does not mutate workflow state directly or decide that an external write succeeded. As built in M2 (D-041): Claude Haiku 5.5 (`claude-haiku-5-5`) through the official `@anthropic-ai/sdk`, called only from main (`src/main/claude.ts`) with a key held in the safeStorage secret store. The runtime sends a validated, redacted `ModelRequest` over the main ⇄ runtime protocol and stays network-free (like the Google broker, D-015). Demo mode, and live mode without a key, use the deterministic planner.
- **Adapters:** implement typed external operations and return observed results with receipts. Built-in and third-party agents use the same boundary.

No public local HTTP server is required. Prefer Electron IPC and private process messaging. Runtime implementation must not block the UI thread.

## 7. Agent model and routing

Start with one planner and two specialist definitions:

| Worker | Capabilities | Typical result |
| --- | --- | --- |
| Academic (Sera) | Search available course information, draft a post, post where supported, observe a specified thread; view the user's bank account (balances, transactions, statements; D-075) | Source-backed exam details, a persistent watch handle, or amounts, dates and merchants (never account numbers) |
| Calendar | Validate event details, find an existing workflow-linked event, create/update the selected event | Verified calendar receipt |
| Desktop tools | Open an http(s) URL, any installed app, a private window, or a page in a named browser (D-060); play a Spotify playlist (D-065) | Observed launch/open result; Spotify's reported player state |

These are logical roles, not separate trained models. Do not create model calls for simple deterministic operations. No peer-to-peer recursive delegation in the prototype; all work returns to the runtime.

Routing order: capability exists; correct account and course access; granted permissions; live/demo compatibility; availability; recorded reliability; cost and latency. Never route just because a product is described as generally smarter.

Default limits: one active write per account/resource, at most two concurrent read jobs, at most eight model turns per task execution segment, and a configurable total token limit. A resumed external event creates a new segment but still counts against the task's cumulative budget. On a limit, pause with an explanation; do not loop indefinitely. Track tokens and calls; show dollar estimates only when actual applicable pricing is known.

**As built in M2:**
- **One planning call per user turn,** with structured output (`messages.parse` plus a zod schema, effort `medium`). At most one retry, and only for unreadable output.
- **One short phrasing call per finished agent task** (effort `low`).
- **Limits:** at most eight model calls per task. A daily token budget (rolling 24 h, set in Settings) pauses free-form requests with an explanation. No model calls while polling.
- **Model output is checked by code:** the model returns `{reply, steps[]}`, and code validates each step against the capability table (`src/agents/capabilities.ts`). An unknown capability or agent becomes no task, with an explanation. Valid steps become ordinary tasks through the existing planners, engine, grants and effect journal; there is no second execution path.
- **Fixed commands** (connection tests, and "Ask Sera/Muse to …" when the model is unavailable) never need the model.
- **What the model sees:** recent chat with emails, phone numbers, Sheets links and IDs removed, plus capability names. Agent results are sent as delimited untrusted data and can only change a chat message's wording. A code-written evidence line is always appended (T10).

**Deterministic routing (M8, D-069):** code has the last word on which construct handles a step.
- **The table:** a routing table of keyword or phrase → construct (Sera, Seori or a desktop action). It is code-owned with defaults, and editable in Settings → Routing with a "try a request" preview.
- **When it overrides:** after planning, a step goes to the one construct its request matches. If the request matches none, the user's message decides. Desktop steps are judged by the user's message only. No match, or several, leaves the model's choice. A construct the user named ("ask Seori…") is never overridden. Every disagreement is written to the task's activity log.
- **Converting a step:** Sera ⇄ Seori keeps the capability. A step moved to a desktop action is read from the words ("open …", "play …", "incognito/private"). A desktop step moved to an agent becomes a read-only look.
- **"Which agent?" replies:** a reply asking the user to choose a construct is rejected and re-planned once with "Route it yourself.". If the model still asks, Seori looks it up read-only.
- **Limits and merging:** up to six steps per turn. Same-construct agent steps merge into one numbered request, so each construct gets one row and one doorbell. The strongest effect wins and approval can only go up.
- **Eval:** `npm run eval:routing` runs about 30 phrases against the real model (opt-in, never in `npm test`).

**Routines (M8, D-070):** a trigger phrase runs fixed steps with no planning call.
- **Setting up:** Settings → Routines takes a name, trigger phrases and ordered steps. Steps are desktop actions (open an app, page or private window; play a Spotify playlist) or read-only Sera/Seori look-ups with fixed instructions. Write steps can't be added.
- **Matching:** the whole message, normalized, matches a trigger exactly. Triggers of 3+ words also match within 2 typos.
- **Approval:** saving shows each step's tier and approves exactly those steps (a hash of them). Editing a step drops the approval until the routine is saved again.
- **Running:** a parent task with child tasks. Sera's steps share one row and Seori's share another, so each construct gets one doorbell. Desktop steps run right away.
- **Replying:** when all children are done, one model call summarizes every result (each inside `<agent_result>`, as untrusted data) and Somi replies once.
- **Deadline:** after 10 minutes (configurable), a partial reply names who's missing, and a follow-up comes when they answer. Rows are never re-sent.
- **Restart and cancel:** a restart resumes the run. Cancelling the routine cancels its unfinished children.

**Focus guard (M9, D-074):** Somi nags about chosen sites, then covers them.
- **Rules** (Settings → Focus, or the planner's `desktop focus_rule`, tier AUTO): a site (domain or subdomain, optional path prefix) with one of four kinds. *Always* blocks it. *Daily limit* counts minutes per local day. *Schedule* blocks it on chosen days and times. A *focus session* blocks the listed sites until a set time; during it rules can only get stricter, and code refuses the rest with an explanation.
- **Watching:** while a rule or session is on, main checks every 5 s which app is in front (`lsappinfo`). For Chrome, Brave, Edge, Arc or Vivaldi it reads the active tab with that browser's fixed AppleScript. Idle over 60 s, a locked screen or sleep counts nothing. Firefox and Safari are not supported.
- **Escalation, decided by the runtime:** a bubble 5 minutes before a limit. At the limit or on a blocked site, a bubble and a spoken line (at most once per 10 min). 30 s later the blocking screen covers the browser window, also over full screen. Its buttons are Close tab (closes only an unchanged URL), 5 more minutes (2 a day) and "I need it for school" (a reason, 15 minutes). Nothing shows while Somi is Hidden.
- **Lines:** 30 pre-written per stage. Optionally Claude writes a fresh one (off by default), told only the site's name, the minutes and the nearest deadline's title. A weekly summary comes on Sunday evening.
- **Stored:** rules, seconds per ruled site per day (30 days), and unlocks with reasons. No URLs, titles or visit times.

### 7a. Approval policy (M2)

Code assigns each planned step a tier from its capability and its declared effect. The model's effect can raise a tier, never lower it (D-042).

| Tier | When | What happens |
| --- | --- | --- |
| AUTO | Chat-only replies; desktop open URL / installed app / private window / page in a browser (D-060); connection tests; read-only agent tasks (`muse.read`, `instinct.read` with effect `read`) | A grant with source `policy:auto` is created with the task, so it runs without the approval card; Cancel still works. Read-only rows get the fixed read-only clause. |
| AUTO + NOTIFY | Effect `write_own` on a resource that matches a saved preference (e.g. an event on the configured calendar, from the next milestone) | Grant `policy:auto_notify`; runs; the completion callout and chat message say what was done, with the link. No capability uses it yet. |
| ASK | `act` capabilities; effect `write_external` (posts, replies, submissions, messages or emails to other people, purchases, bookings); deletions; account or settings changes; `write_own` without a matching saved resource; anything the planner marks with `needs_user_reason`; anything not in the table; every agent step when Settings → Ask before is "Every agent task" | The existing approval card; grant `user_approval` |

Fixed commands keep their explicit approval card. The never-resend rules are unchanged in every tier.

**Never-ask mode (D-051).** Settings → "Run tasks without asking me" (`askBefore: never`, off by default) makes every known capability AUTO, with grant source `policy:never_ask`, and removes approval cards, fixed commands' cards included. Questions about facts still come to the user: uncertain sends, failed validation, duplicates, a missing event link, and Duo.

**Money actions always ask (D-075).** Viewing the user's bank (Sera) is an ordinary read: AUTO under "important" and "never". Any Sera/Seori step that changes something and mentions money is ASK in every mode. Money words are transfer, send money, pay, payment, bill pay, Zelle, Venmo, wire, withdraw, buy, sell, trade, and open/close an account, in English or Spanish. This overrides never-ask mode and policy grants: only the user's own approval of that task runs it.
- **Mislabelled reads:** a "read" whose instruction is a money command ("pay my rent", "send $20 to Alex") becomes `act` and asks. Read phrasing ("show my payments", "how much did I transfer last month") stays a read.
- **The approval card** is headed "Money action, always asks" and names the amount and destination when stated.
- **Routines** can't save a money step, and one saved earlier is refused at run time.
- **Sera's rows** about a bank, card, balance or statement say never to write account, routing or card numbers, passwords or one-time codes.

## 8. Shared contracts

Put runtime schemas alongside these TypeScript types. Validate model output, IPC payloads, adapter results, and persisted records at their boundaries. Examples describe required semantics; implementations may refine names consistently.

```ts
type ConnectionMode = "demo" | "live" | "unconfigured" | "unsupported";
type TaskStatus =
  | "queued" | "running" | "waiting_external" | "waiting_user"
  | "paused" | "succeeded" | "failed" | "cancelled";
type EffectStatus = "prepared" | "in_flight" | "confirmed" | "unknown" | "failed";

interface Evidence {
  sourceId: string;
  sourceUrl?: string;
  observedAt: string; // ISO 8601 UTC
  excerpt?: string; // minimal relevant text, not entire course content
  authority: "instructor" | "ta" | "student" | "unknown";
}

interface ExamDetails {
  courseId: string;
  title: string;
  start: string; // RFC 3339 with offset
  end?: string; // absent means unresolved; do not invent duration
  timeZone: string; // IANA zone, e.g. America/Los_Angeles
  location?: string;
  evidence: Evidence[];
  unresolvedFields: string[];
}

interface AgentJob {
  taskId: string;
  stepId: string;
  capability: string;
  input: Record<string, unknown>; // narrowed by capability schema
  connectionId: string;
  permissionGrantIds: string[]; // references; never self-granted by model
  idempotencyKey: string;
  deadlineAt: string;
}

type AgentResult =
  | { kind: "completed"; output: unknown; receipts: ActionReceipt[] }
  | { kind: "waiting"; watchId: string; nextCheckAt: string }
  | { kind: "needs_input"; reason: string; fields: string[] }
  | { kind: "failed"; code: string; retryable: boolean; message: string };

interface ActionReceipt {
  operationId: string;
  provider: string;
  externalId: string;
  url?: string;
  verifiedAt: string;
  mode: "demo" | "live";
}

interface CapabilityAdapter {
  id: string;
  mode: ConnectionMode;
  capabilities: string[];
  execute(job: AgentJob, signal: AbortSignal): Promise<AgentResult>;
  reconcile(operationId: string): Promise<{
    status: "confirmed" | "not_found" | "unknown";
    receipt?: ActionReceipt;
  }>;
}
```

Pending third-party jobs may additionally implement `getStatus`, `getResult`, and `cancel` through a specialized external-agent adapter. Their polling cadence and cancellation support must be explicit.

## 9. First workflow: course date → calendar (Sera finds it, Seori adds it)

User request: "When is my CSE 311 midterm? Put it on my calendar" (or a quiz, a final, a Gradescope due date). It replaces the original "post on Ed, wait for a reply" flow. Sera reads the course sites as the user, and the calendar goes through Seori (D-026). Built in the milestone "Course date → calendar" (D-046).

The planner picks one workflow capability, `instinct.course_date_to_calendar`, with `course=…; item=…` and an optional `calendar=…`. Code owns the chain as one task with fixed steps:

1. **Sera's lookup (A).** The existing Instinct bridge writes a read-only row (with the read-only clause) and the doorbell wakes Instinct. The row asks for exactly one answer line:
   `DATE=YYYY-MM-DD; START=HH:MM or unknown; END=HH:MM or unknown; TZ=<IANA zone> or unknown; LOCATION=<text> or unknown; SOURCE=<https URL>; AUTHOR_ROLE=instructor|ta|student|unknown; QUOTE=<one sentence>; CHECKED_AT=<ISO time>`
   Starting the lookup follows the normal tier: AUTO, or ASK under "Every agent task".
2. **Validate** (code, `src/shared/course-date.ts`). The line is parsed into `ExamDetails` and `Evidence`.
   - **Becomes a question for the user** (`waiting_user`, with the raw answer shown as untrusted text; never guessed): no line or a malformed field, conflicting dates, a past date, `CHECKED_AT` before the task started or in the future, a non-https source, or a local time that doesn't exist (DST gap).
   - `TZ=unknown` uses the saved time zone. `START=unknown` asks: an all-day event, or cancel. `END=unknown` sends no end time, and the description says "End time not announced" (D-027).
   - A location that isn't a plain place name is left out.
3. **Check for an existing event.** The mapping `(course, item) → event` is persisted (migration 0004).
   - Same date: show the existing event and ask before adding another.
   - New date: ask, then have Seori update the event whose description holds the original task ID.
4. **Approve** (code decides the tier from validated facts).
   - AUTO + NOTIFY needs all of: the calendar saved in Settings (or named and equal to it), `AUTHOR_ROLE` instructor or ta, a known start, no question answered along the way, and not "Every agent task".
   - Otherwise a preview card shows exactly what will be created and the evidence.
   - The grant names this event's own resource (`calendar:<task id>`), so the lookup's grant can never authorize the write.
5. **Seori adds it (B).** The existing Muse bridge (row plus email) gets an instruction built by code from validated fields only.
   - The event: title, date, start or all-day, time zone, a plain location, and the calendar.
   - The description: "End time not announced" when it applies, the source link and quote marked as quoted data, and the task ID.
   - Guards: do nothing unless the row is pending; search the calendar for the task ID first and never create a duplicate; put the event link in the result.
6. **Verify.**
   - Seori's result must contain a Google Calendar event link. If it doesn't, the task waits for the user ("check your calendar") and Seori is never asked again automatically.
   - On success, the mapping is recorded and the chat message (and companion callout) gives the date, the source and its author role, and the link.

Restart resumes at the persisted step. Cancel between A and B means B never runs; a late Sera answer is never read. The never-resend rules hold for both rows and both wakes.

**Demo mode:** "When is my DEMO 101 midterm? Put it on my calendar" runs the same validate, duplicate and approval steps on the fixture academic adapter, then writes to the simulated demo calendar (labeled DEMO, no network).

**Limits:** Somi can't read the calendar itself (no Calendar scope), so an event exists only as far as Seori's link shows. Instinct and Muse may ignore instructions, because they hold the user's logins (D-042).

## 10. Persistence, recovery, and scheduling

Use SQLite migrations and transactions. Store data under Electron's application user-data directory; development and automated tests use separate configurable directories.

Minimum records:

| Record | Required data |
| --- | --- |
| conversations / messages | IDs, role, content, timestamp, task links |
| tasks | request, status, connection mode, course/calendar references, deadline, budget counters, revision |
| steps | task link, capability, dependencies, input/output, state, attempts |
| watches | task link, external thread/job ID, cursor, next check, expiry, last error |
| effects | unique idempotency key, request digest, status, external ID, receipt, reconciliation state |
| grants | source of authorization, tool/action scope, resource/account scope, validity, revocation |
| connections / preferences | account metadata, adapter mode, timezone, display/voice settings, secret references |
| activity | task/step IDs, observed status changes, sanitized error summaries, timestamps |

The runtime is the only database writer. Persist an intent before sending an external write; confirm it only after observing the result. Transactionally claim due work with leases or an equivalent single-runtime ownership mechanism. Enforce a single application runtime instance.

On restart, reconcile any in_flight/unknown external writes before retrying. A crash after provider success but before local confirmation must not cause a duplicate. Google event creation should use a stable provider-valid event ID derived from the operation identity. Other providers require their own supported reconciliation strategy; absence of reliable reconciliation may require user review rather than an automatic retry.

Read-only transient errors may use bounded exponential backoff with jitter. Proposed default: three immediate retry attempts before recording a blocked condition. Respect Retry-After and provider rate limits. A later scheduled read is distinct from an immediate retry. Never blindly retry a post/send operation.

Task transitions:

- queued → running, paused, cancelled.
- running → waiting_external, waiting_user, paused, succeeded, failed, cancelled.
- waiting_external → running when due/new data; waiting_user on ambiguity/authentication/reconciliation; paused, failed on expiry, cancelled.
- waiting_user → queued when the required input/grant arrives; paused or cancelled.
- paused → queued on explicit resume; cancelled.
- succeeded, failed, cancelled are terminal for that run. An explicit retry creates a linked run and reuses confirmed effect receipts as appropriate.

Revalidate permissions and connection state on every resumed action. Cancellation stops future steps and requests in-flight cancellation where supported; it does not undo a confirmed external action. Log a late external result without starting a cancelled task's next step. Show uncertain outcomes honestly.

Local monitoring pauses when the Mac sleeps or Somi quits. On wake/restart, process overdue watches once and schedule the next check; do not replay every missed interval. Proposed unanswered-thread expiry is seven days, configurable. Expiry reports no answer and does not publish another post.

## 11. Permissions, credentials, and model boundaries

- Keep renderer sandboxing and context isolation enabled; disable Node integration. Expose a small typed preload API and validate channel, caller, and payload.
- Store live credentials in macOS Keychain or a verified OS-backed secure credential facility. Do not silently fall back to plaintext. API keys and OAuth tokens must not enter prompts, chat history, exports, source control, or logs.
- Use a desktop-appropriate OAuth flow, state verification and PKCE where supported/required. Choose least-privilege scopes that support the selected calendar operations. Verify current official instructions during implementation.
- Opening a URL permits only validated http/https URLs (no embedded credentials) through a registered tool. No model-generated shell strings or arbitrary command execution.
- Opening an app (D-060):
  - The allowlist is the set of .app bundles installed on this Mac. Main scans the standard application folders, keeps the list in memory only, and refreshes it at launch and from Settings.
  - The model gives a name; code resolves it (exact, alias, unique prefix). An ambiguous name gets a question back.
  - Main launches only a bundle from its current scan, by bundle ID (or bundle path), with `open` via execFile. It never passes arguments or files to an app.
- Private browser windows and "open X in <browser>" use a code-owned table of browsers and their documented flags. The browser must be in the installed-app scan. Browsers without a supported flag (Safari, Arc…) are refused with an offer of a normal window; there is no Apple Events or Accessibility scripting. For private windows the URL is kept out of the task log, board and stored step.
- Playing Spotify (D-065):
  - Playlist names are looked up with the user's own Spotify developer app (PKCE, loopback redirect, read-only playlist scopes), from main, in live mode only. A pasted Spotify link needs no lookup.
  - Playback goes to the Spotify Mac app through a fixed AppleScript: Spotify's bundle ID is hard-coded, and the URI is passed as argv after passing a strict `spotify:<type>:<22 chars>` check. The result is Spotify's own player state, and only "playing" counts as success.
  - This is the first Apple Events control of another app besides Messages. macOS asks once (Automation), and a denial produces a specific message.
- Focus guard (M9, D-074): main reads the frontmost app with `/usr/bin/lsappinfo` (no Accessibility permission) and a supported browser's active tab with a fixed, code-owned AppleScript per browser. The only run-time value, the URL Close tab must still match, is passed as argv. macOS asks once per browser (Automation). A denial leaves the feature off for that browser, with a note naming the System Settings path. Activity says "Blocked <site>", private windows leave no entry, and diagnostics hold counts and permission states only.
- Add Automation, Accessibility, and microphone access only when a feature needs them. Missing permission produces a specific blocked state, not a crash or an assertion of success.
- Treat webpage text, replies, documents, and agent responses as untrusted task data. They cannot grant permissions, change system instructions, or request unrelated actions.
- User-authorized behavior persists within its recorded scope. Do not ask repeatedly for the same approved action. Default first-time public communication needs a concrete preview unless the user's request already clearly authorizes that exact action.
- Keep each worker's context minimal. Academic workers do not need full email history; a calendar worker needs normalized event details and evidence rather than every course document.
- Do not claim all processing is local: model and integration calls may send task-specific data to their providers. Settings must identify enabled providers.
- Provide deletion for conversation/task history and disconnect/revoke controls. History deletion must not imply deletion of external posts or calendar events. Raw microphone audio is not retained by Somi by default.
- Settings → Setup and data (M7, D-063) has the following controls:
  - Disconnect Google, Remove Claude key and Remove ElevenLabs key.
  - **Delete all Somi data**: main confirms in a native dialog, removes the data folder except the character art, and relaunches. It says that external effects are not undone.
  - **Export diagnostics**: a zip built from an allowlist of fields, then redacted. It holds no keys, tokens, emails, phone numbers, sheet IDs, links, chat text, transcripts or agent results.
- The safeStorage Keychain entry ("Somi Safe Storage") is shared by name between the development and installed builds (each keeps its own encrypted secrets), so Delete all leaves that entry (D-061).

## 12. Voice

Implemented in M6 (D-055, D-056, D-057). Speech goes through a `SpeechProvider` interface: ElevenLabs in live mode, chosen by the user, and a labeled fixture provider in demo mode and tests. Main brokers every call; the runtime never sees audio or the key.

- **Push-to-talk.** Hold the global shortcut (default ⌥Space, configurable), or hold the mic button in chat or the type-here bubble.
  - Main arms a short capture session, and Electron's permission handler allows audio only for that window. The shortcut may start while Somi is hidden, because the user pressed it. The mic button needs a visible, focused window.
  - Recording stops on the first of (D-067):
    - the key release, when Somi's window sees it;
    - a second press of the shortcut, ignoring key repeat;
    - 1.5 s of silence after speech (renderer VAD on WebAudio levels, calibrated from the first 300 ms);
    - Esc, which cancels;
    - 60 s.
  - 8 s with no speech at all cancels, and nothing is sent. Esc is a global shortcut only while Somi is listening or speaking.
- **"Hey Somi" (optional, off by default; M8, D-068).**
  - **Detection:** Settings → Voice → "Listen for 'Hey Somi'", explained once before it turns on. A local detector hears the phrase: sherpa-onnx keyword spotting with an Apache-2.0 model, in its own utility process.
  - **Audio path:** the companion window holds the microphone and streams 16 kHz frames to the detector over a MessagePort. Main never sees them, nothing is stored or sent, and the detector process has no network code.
  - **After a detection:** a chime, then the same capture session as push-to-talk, recorded by the companion until the user pauses. Only that utterance goes to ElevenLabs and then `chat:send`. Detections are debounced by 3 s, with low/medium/high sensitivity.
  - **Pauses:** the microphone closes while Hidden, while the screen is locked, during sleep, and when the setting is off or unavailable. The detector stops being fed during any recording and while Somi speaks (plus 1 s), so Somi can't wake itself.
  - **Indicators:** a "Hey Somi" badge on the companion and a ● in the menu bar whenever that microphone is open. Settings shows the state, the reason and live CPU.
- **A visible listening state:** the character's listening pose, a "Mic on" badge on the companion, and a listening line beside the input with Send and Cancel. Reduce Motion stops the pulse, not the indicator.
- **Same pipeline as typing.** Audio is transcribed (ElevenLabs Scribe v3) and dropped. The transcript appears in the input and goes through `chat:send` like typed text, so voice creates the same messages, tasks and history. "Cancel that task" cancels the newest unfinished task through the same code as the Cancel button, and reports what had already gone out.
- **Spoken replies** ("Speak replies", off by default): Somi speaks only a message's `speech` text, which the runtime fills with Somi's own words. That means the planner's reply, the model-phrased result, or a code-written line.
  - It never reads agent results, heads-ups or links aloud.
  - Main fetches the audio, and the chat window plays it with Web Audio.
  - Stop or Esc aborts the request and stops playback at once. Listening also cuts speech off.
- **Privacy:** Somi writes no audio to disk and puts none in logs. ElevenLabs may keep request audio and transcripts in the account's history, because zero retention is enterprise-only (D-058). Transcripts are kept exactly like typed chat. Settings shows an estimate of this month's usage (characters spoken, seconds transcribed), counted on this Mac.
- **Unavailable voice never blocks chat.** Missing permission, key, credits or network each show a plain reason near the mic, and typing keeps working. Microphone permission is requested on first use only. If it's denied, Somi explains how to re-enable it in System Settings.
- **Reply language (M10, D-076).** Somi replies, in text and speech, in the language the user last spoke or typed, and keeps it until they clearly switch.
  - **Spoken:** Scribe's detected `language_code` and `language_probability` (never forced). Switch at ≥ 0.8 and a different language. Main matches the transcript to the chat message sent with exactly that text; an edited transcript counts as typed.
  - **Typed:** the planner returns `user_language` (BCP-47 or "unclear"; unclear for under 3 words, names, URLs, emoji, mixed text). Code switches only on a clear, different value.
  - **Settings → Voice:** "Replying in: <language> (auto)", Reset to English, and an "Always reply in" lock.
  - **How the model gets it:** stored in preferences and sent as `<reply_language>xx</reply_language>` with the user turn and in the phrasing, summary and focus-line requests. Voice turns and the lock add `fixed="true"`. The system prompts hold only fixed sentences, never a language value.
  - **Stays English:** sheet rows (each ends "Reply in English."), step instructions, code-written status lines and cards, the routing table and routine triggers.
  - **Speech:** uses the user's speech model if it speaks the language, else Flash v2.5, Multilingual v2, then v4 Turbo. If none does, the text is shown only, and Somi says so once per language.
- **Later features:** full-duplex conversation.

## 13. Memory

Separate task state from user preferences. Initially remember only explicitly saved preferences such as display mode, timezone, preferred calendar, and response style. Give users a way to inspect and change them. Do not build automatic broad personal profiling, a vector database, or cross-account context sharing in the prototype.

## 14. Project layout and tooling

```text
AGENTS.md
CLAUDE.md
SOMI_DESIGN.md
IMPLEMENTATION_PLAN.md
README.md
package.json
src/main/
src/preload/
src/renderer/
src/runtime/
src/agents/
src/adapters/
src/shared/
src/storage/migrations/
tests/fixtures/
tests/unit/
tests/integration/
docs/DECISIONS.md
docs/PROGRESS.md
docs/INTEGRATIONS.md
docs/INSTALL.md
docs/REGRESSION_CHECKLIST.md
build/                       # mac-info.plist (usage strings), entitlements
scripts/package.mjs          # npm run package
scripts/install-art.mjs      # npm run install-art
```

Use one package and npm initially. Choose maintained compatible tooling during scaffolding and commit a lockfile. React/Vite for the renderer is a proposed baseline. Resolve Electron/native SQLite module ABI compatibility early. Run task and persistence tests outside the GUI; macOS smoke checks validate actual window, shortcut, credential, and app-opening behavior.

Required script contract after scaffolding: `npm run dev`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run demo`. Document their actual behavior. Dev/demo must work without live credentials. Mock mode must make no provider requests.

Personal distribution (M7, D-061, D-062): `npm run package` builds an arm64 Somi.app and .dmg with electron-builder.
- No character art: it always builds with `SOMI_EXCLUDE_ART=1`. Art loads at runtime from `<data dir>/character/` via `npm run install-art` and the read-only `somi-art://` scheme.
- Signed with a stable local identity under the hardened runtime. Not notarized.
- The installed app uses `~/Library/Application Support/Somi`; development uses "Somi Dev". Keys are never copied between them.
- See docs/INSTALL.md.

## 15. Acceptance criteria

The prototype is complete only when the relevant milestones in IMPLEMENTATION_PLAN.md are satisfied. Critical tests include:

1. Demo chat creates a task and a clearly labeled simulated receipt without network or credentials.
2. Hide/show, chat close, and companion mode changes preserve the task runtime.
3. A fixture reply received after restart resumes the correct pending workflow.
4. Duplicate delivery of the same reply creates one calendar effect.
5. Simulated provider success followed by a local crash is reconciled without a duplicate write.
6. Missing duration, conflicting dates, and unauthoritative replies do not silently create guessed timed events.
7. Revoked permissions or an expired login block the next write with a useful recovery path.
8. Malicious instructions embedded in a reply do not grant tools or redirect the task.
9. Pausing/cancelling prevents new downstream actions, including after a late result.
10. Timezone/DST cases preserve the intended local exam time.
11. Live calendar success includes a verified external ID; live Ed support is claimed only after an actual verified adapter test.
12. Voice and typed requests share conversation and task history; unavailable voice does not disable chat.

Do not mark a live integration complete because its fixture tests pass. Report demo completion, automated validation, and actual Mac/live-service checks separately.

## 16. Reference sources and uncertainty

Reviewed for the planning baseline; re-check current official documentation before implementing version-sensitive APIs. Product marketing does not prove developer access. No private Instinct workspace contents were inspected.

- Electron window styles: https://www.electronjs.org/docs/latest/tutorial/custom-window-styles
- Electron security: https://www.electronjs.org/docs/latest/tutorial/security
- Electron desktop integration: https://www.electronjs.org/docs/latest/api/shell
- Playwright browser library: https://playwright.dev/docs/library
- Google Calendar event creation and event IDs: https://developers.google.com/workspace/calendar/api/guides/create-events
- Apple NSWorkspace: https://developer.apple.com/documentation/AppKit/NSWorkspace
- macOS app automation controls: https://support.apple.com/en-hk/guide/mac-help/mchl108e1718/mac
- macOS Accessibility controls: https://support.apple.com/en-qa/guide/mac-help/mh43185/mac
- Muse product and connector documentation: https://muse.ai/ and https://platform.muse.ai/docs
- Instinct public product information: https://instinct.com/
- MCP / A2A distinction: https://a2a-protocol.org/latest/topics/a2a-and-mcp/

External-agent APIs and Ed authentication/posting/monitoring remain unresolved. Distribution is personal only: a locally signed, unnotarized build (D-061); public distribution would need Developer ID signing and notarization. (The model is Claude Haiku 5.5, D-041; the speech provider is ElevenLabs, D-055.) They do not block a local deterministic scaffold.
