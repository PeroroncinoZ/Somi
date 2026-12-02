# Project Somi — Design Doc, Reviewed

Review date: 2026-12-01 · Scope: the "Proposed design" and "Technical design" sections of the original Google Doc

**Revision 2 (2026-12-01):**
- You confirmed that Instinct reaches Ed, Canvas, and Gradescope by signing in as you, with your UW NetID and Duo.
- Scope is narrowed to **Muse and Instinct integration only**. Grok and other agents are deferred.

**Revision 3 (2026-12-01):** You confirmed Instinct can use Muse directly, without Gmail. Agent-to-agent handoffs are now allowed inside an approved step (P2).

**Revision 4 (2026-12-01):** Instinct uses Muse by operating Muse's website in a browser, signed in to your account. It creates the task or reminder, then checks the page to confirm it saved.

**Status update (2026-12-01, after implementation; supersedes the status tags below where they conflict):**
- The **Instinct bridge is [Implemented] and verified live** with the manual doorbell (Copy → you send by iMessage → "I sent it"). The `SOMI-ACK` connection test passed through Somi, and a real read-only Gradescope task completed. So "Somi → Instinct leg [Unknown]" (§P2 table, T5 item 5b, step 4 of the workflow table) is now verified for the manual doorbell. Email intake is still unused, and the automatic iMessage doorbell is still unbuilt.
- Adopted from this review: one sheet with `assigned_to` (T3), manual doorbell first (D4), Duo → `needs_input` (T5.2, with a small deviation), a connection test per agent (T2), and "status ≠ pending → ignore" in the row. See docs/DECISIONS.md D-019–D-025.
- The **Muse bridge** is still [Implemented] with its live test pending.
- Current status lives in docs/PROGRESS.md and docs/INTEGRATIONS.md. This review is not kept in sync beyond this note.

The review labels every claim with one of these tags:

| Tag | Meaning |
| --- | --- |
| **[Implemented]** | Code exists in this repo and passes automated tests with fakes. No live run yet unless stated. |
| **[Verified-user]** | The user observed it working, outside Somi. |
| **[Verified-docs]** | Confirmed in the provider's current official documentation. |
| **[Reported]** | Only third-party or press sources say so. Plausible, not proven. |
| **[Unknown]** | No evidence either way. Treat as not working until tested. |
| **[Proposed]** | A recommendation from this review. |

---

## Review

### 1. Verdict

The vision is coherent and buildable: one desktop character in front, several existing agents behind it, with Somi tracking every task. Three parts of the current design keep it from working reliably:

1. **Unchecked agent-to-agent handoffs.** Instinct can reach Muse directly **[Verified-user]**. But if Instinct passes the midterm date straight to Muse, Somi is out of the loop at the one point where it must check the data: before the date becomes a calendar event.
2. **Email as the data channel.** Email is a good way to *wake* an agent. It is a poor way to *return results*, because replies are free text with no status field and no reliable link to the task. Your Sheet idea fixes this, and the repo already uses it for Muse.
3. **Somi's link to Instinct is unverified.** You've confirmed that Instinct can read and post on Ed, Canvas, and Gradescope by signing in as you (§T5). It also updates Sheet rows when asked. What's still missing is an automatic way for Somi to wake Instinct (T5 item 5). Separately, nothing shows Muse handles calendars better than Instinct, or better than Somi calling Google Calendar itself.

The fixes below keep the product as you described it and make the plumbing simpler.

### 2. Where things stand today

| Capability | Status | Evidence |
| --- | --- | --- |
| Desktop shell: menu bar, chat, tasks, draggable companion, Hidden/Compact modes, multi-display re-homing | **[Implemented]** | docs/PROGRESS.md M1. Some manual Mac checks still pending. |
| Durable task engine: SQLite, steps, watches, effect journal, grants, pause/resume/cancel, restart recovery | **[Implemented]** | `src/runtime/`, 105 tests |
| Somi → Muse: add a Sheet row, send an email, poll the row | **[Implemented]**; live run **pending** | `src/adapters/muse-bridge.ts`, SOMI_DESIGN.md §4a |
| Muse acts on email from your verified address and updates a Sheet row | **[Verified-user]** 2026-11-28 | docs/INTEGRATIONS.md |
| Muse has an email inbox (@muse.ai) that accepts mail only from verified sender addresses | **[Reported]** | Secondary coverage only; no official Meta page found |
| Muse has Gmail, Calendar, and Drive connectors, and asks for confirmation before sending or spending | **[Reported]** | Press and guides |
| Muse public inbound API (submit, status, result) | **[Unknown]**, none found | Connector docs describe outbound access only |
| Instinct reachable by email (an agent mailbox at mail.instinct.com), iMessage, WhatsApp | **[Reported]** | Third-party reviews |
| Instinct can read and act on Ed, Canvas, Gradescope | **[Verified-user]** 2026-12-01 | Signs in as you with your UW NetID; you approve Duo push or text it the passcode. Done: Gradescope due-date checks, Ed discussion posts. |
| Instinct updates a row in the Somi Task Queue Sheet when asked | **[Verified-user]** 2026-12-01 | Hand test: you texted the `SOMI-ACK` instruction and Instinct completed the row |
| Instinct has its own email inbox | Not for you: Instinct says it uses **your Gmail** **[Verified-user]** 2026-12-01 | So emailing Instinct isn't a doorbell unless Instinct watches your inbox on its own **[Unknown]** |
| Instinct can use Muse directly, without Gmail | **[Verified-user]** 2026-12-01 | Browser use of Muse's website, signed in to your account; Instinct creates the task and checks that the page saved it. No API involved. |
| Instinct inbound API | **[Unknown]**, none found | |
| Grok (xAI) API | Deferred (scope) | An official API exists **[Verified-docs]**; out of scope for now |
| Ed API | **[Unknown]**, unofficial | Community clients use a personal token from Ed settings; no official public docs found |
| Google Calendar event create with client-chosen event ID | **[Verified-docs]** | Calendar API events guide |
| Gmail send with `gmail.send` scope; Sheets read/append | **[Verified-docs]** | Already used by the bridge |
| Live model planner, voice, Ed adapter, Calendar adapter, Instinct adapter | **[Proposed]** (M2–M6) | IMPLEMENTATION_PLAN.md |

### 3. Product vision: kept, with two flagged changes

Kept as written: the Capri-style single persona over many constructs; Jarvis-style chat and voice control; opening tabs and apps; an on-screen character with expressions that moves across displays; splitting work across agents; Somi reporting when a task is done; the names Seori (Muse) and Sera (Instinct).

> ⚠️ **Major change 1 — Somi owns the checkpoints.** Agents may hand work to each other (Sera → Seori works today) only *inside* a step whose inputs Somi has already validated and you've approved. Any result that decides what happens next (a date, a recipient, post text) comes back to Somi first. *What you lose:* Sera can't decide on her own to have Seori write something Somi hasn't seen. *Why:* see P2.

> **Decided (D2, 2026-12-01): Muse creates calendar events,** through the Muse bridge (email + Sheet), as in your original design. The direct Google Calendar API was the review's recommendation and is not used. The T4 guards apply: `task_id` in the event description, search before creating, event link required in `result`. Somi can't independently verify the event without Calendar read access.

One clarification: Seori and Sera are presentation names. Somi can give them voices and on-screen identities, but it cannot change how Muse or Instinct actually behave.

### 4. Proposed design

#### P1. "Somi may be an agent itself or some API to a model" → decide: ordinary code + one model call

This was the open question in your doc. Recommendation **[Proposed]**:

- **Somi's core is plain code**: the task runtime that already exists. It owns state, waiting, retries, routing tables, and verification, so none of these depend on a model.
- **One model API call per user turn** handles conversation, personality, and turning a request into a structured plan: steps, the agent for each step, and the inputs. The model proposes; code validates the plan against a capability table and executes it.
- **Simple requests never touch an external agent.** "Open Canvas" or "what's on my calendar" run locally or through a direct API.

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Code runtime + model for planning and chat (recommended)** | Predictable, testable, cheap; crash recovery is plain DB state; the persona lives in the prompt | Needs a model API key: one key, for Somi only |
| B. Somi as a full autonomous agent (model loops over tools) | Most "dynamic" | Hard to make idempotent; model polling burns tokens while waiting hours for an email; hard to test |
| C. No model, rules only | Zero cost, fully deterministic | Can't understand free-form voice or chat, and has no personality |

"Dynamic when deciding" in your Technical design means the *model* picks the plan, while *code* enforces which plans are allowed. That keeps both "inherent rules" and flexibility.

Unresolved: which model provider powers Somi's planning and chat. This is not an "agent" in the Muse/Instinct sense, but M2 needs it.

#### P2. "Agents communicate on progress between each other while Somi keeps track" → allowed inside approved steps

**[Verified-user]** Instinct can use Muse directly, without Gmail. That settles feasibility. Problems that remain when an agent hands off *unchecked* data:

- **No checkpoint.** If Sera tells Seori "midterm is Oct 14 7pm", Somi can't check the source, timezone, or duration before an event exists.
- **Somi can't see the handoff.** Instinct↔Muse traffic happens outside Somi. Somi learns only what Sera writes back to the Sheet.
- **Somi can't reconcile duplicates it can't see.** If Sera isn't sure Seori acted, and asks again, you may get two events. Somi has no record of either request.
- **Loops and injection.** Two agents that act on each other's output can trigger each other in a loop. Instinct has reportedly been manipulated by instructions inside incoming email **[Reported]**.

**[Proposed] Rule:** an agent may delegate to another agent only to carry out a step whose *exact payload* Somi has already validated and you've approved. Example: "Have Seori create this event: title, calendar, start, end, timezone." Results that decide the next step always come back to Somi first.

How the handoff works **[Verified-user]**: Sera opens Muse's website signed in as you, clicks through to create the task or reminder, and checks the page to confirm it saved. This is browser automation of a consumer UI, so:

- **It breaks when Muse's website changes.** Somi sees that only as a Sera `failed` or `needs_input`, or as a timeout.
- **A click can double-submit,** and Somi can't see Muse's page to reconcile. Put the `task_id` in the text Sera types into Muse, so Sera (and you) can search for it.
- **Instinct holds your Muse login** as well as your UW login, so one compromised Instinct account reaches both.
- **Labeling:** Somi shows this route as "via Instinct, using Muse's website". It is not a Muse integration (SOMI_DESIGN.md §4 forbids implying one).

For handoffs inside a step, add to Sera's instruction:

> Before creating anything in Muse, search Muse for `<task_id>`. If you find it, don't create another. Create it once, with `<task_id>` in the text. Confirm it saved. If you're not sure, set `needs_input` and don't retry. Put what you saw (the item title, plus the event link if Muse made one) in `result`.

"Progress" still means the agent updating its status cell (`pending → completed | failed | needs_input`), which Somi polls.

**Two routes for Muse work** (decision D10):

| | Somi → Muse bridge directly | Somi → Instinct, which asks Muse |
| --- | --- | --- |
| Status | **[Implemented]**; live test pending | Handoff **[Verified-user]**; Somi → Instinct leg **[Unknown]** |
| Hops | 1 | 2 |
| Channel to Muse | Email from your verified address, which Muse accepts **[Verified-user]** | Sera driving Muse's website as you |
| Fragility | Low: email and Sheet formats are stable | Breaks when Muse's website changes |
| What Somi sees | Muse's own row: status and result | Only Sera's report of what Seori did |
| Bridges to maintain | Two (Muse and Instinct) | One (Instinct), if every task goes through Sera |
| Best for | Somi-originated Muse tasks | A step Sera is already running that needs Seori's help |

Recommendation, stronger now that the mechanism is known: keep the direct Muse bridge for tasks that start in Somi. It's already built, has one hop, uses a channel Muse accepts, and Somi can see the result. Allow Sera → Seori only inside approved Instinct steps, for work Sera is already doing.

#### P3. "Somi will tell the user if the task is finished" → define "finished"

**[Proposed]** A task is finished only when Somi has *observed* evidence: a Sheet row with `completed` and a result that validates, or an API response with an external ID. Somi never trusts an agent saying "done" without that evidence. The engine already works this way (no success toast without a receipt).

Somi always reports one of four outcomes: **done**, with a link; **needs you**, with the question; **failed**, with the reason; **gave up**, after a timeout with no answer.

#### P4. Voice: "somi can you…"

A wake phrase needs an always-on microphone. Keep it phased: push-to-talk first, wake word later (already the plan in SOMI_DESIGN.md §12). Voice and chat create the same task, so nothing in the orchestration depends on voice.

#### P5. "Splits it so different agents can work on it in parallel"

Your own example is sequential: the date must exist before the event. Model a plan as **steps with dependencies**: independent steps run in parallel, dependent steps wait. The engine already has steps; dependency edges are part of M5. Don't promise parallelism where the data flow doesn't allow it.

### 5. Technical design

#### T1. "No use of APIs" contradicts the design

Sending and reading Gmail programmatically *is* an API, the Gmail API with Google OAuth. The same goes for Sheets, and Somi needs a model API to understand requests. What your design actually avoids is **API keys for Muse and Instinct**, because neither offers one. **[Proposed]** Restate the constraint as:

> No unofficial or private APIs. Use official APIs (Google, the model provider) where they exist. Reach agents that have no API through channels they officially accept, such as email from a verified address.

#### T2. Gmail as the transport → use email as the doorbell and the Sheet as the mailbox

| Approach | Status | Verdict |
| --- | --- | --- |
| Email out, email reply back; Somi parses reply text | Original idea | ❌ Needs a restricted Gmail read scope. Replies are free text with no status field, quoted threads confuse parsing, and replies are hard to match to tasks. |
| **Email out to wake the agent; agent writes a Sheet row; Somi polls the row** | **[Implemented]** for Muse | ✅ Structured status and result fields, keyed by `task_id`; Somi needs only `gmail.send` |
| Direct agent API | Not available for Muse or Instinct | ✅ Use it the moment one is officially published |

What the Sheet row does well: one row per task, an exact `task_id` key, a status vocabulary, and a place for the result. Somi already validates all of these and treats unknown statuses as "needs you". Because rows are appended with `RAW` input, formulas are never evaluated.

Expected latency: minutes. An email-driven agent replies on its own schedule, and Somi polls every 60 s. Set the user's expectations in the UI: Somi shows the "waiting" pose rather than spinning. Polling is far inside Google's published Sheets read quotas.

#### T3. "Google Sheet or a local database" → both, each with one job

- **SQLite is the source of truth** **[Implemented]**: tasks, steps, effects, receipts, grants, and history. It survives restart and works offline.
- **The Sheet is the exchange surface** for agents that can't reach your Mac. It is not authoritative. If the Sheet and SQLite disagree, Somi trusts SQLite plus what it observes, and flags the mismatch.
- **"Tests if the communication is working"** is already built: the `Test Muse connection` task with a one-time `SOMI-ACK-…` code. **[Proposed]** Give every new agent the same check before any real task uses it.

**[Proposed]** For a second agent, keep **one Sheet with the existing `assigned_to` column** (`muse`, `instinct`). Somi validates that the row it reads is still assigned to the agent it dispatched. Don't add a Sheet per agent until two agents start editing each other's rows.

#### T4. "Send it for Muse to put on Google Calendar" → the weakest step

| | Calendar through Muse (email + Sheet) | Calendar direct from Somi **[Proposed]** |
| --- | --- | --- |
| Feasibility | Muse has a Calendar connector **[Reported]**. It may require in-app confirmation before writing **[Unknown]**. | Official API **[Verified-docs]**. Somi already has Google OAuth; add the `calendar.events` scope. |
| Duplicate protection | Weak. Somi can't choose the event ID, so a resent email might create two events. | Strong. Somi chooses a stable event ID from the workflow, so a retry hits the same event. |
| Verification | Somi sees only Muse's claim, unless it also gets Calendar read access. | The API response contains the event ID and link. |
| Latency | Minutes | About a second |
| Product fit | Seori visibly does the work | Somi does it; Seori is free for tasks only Muse can do |

Recommendation: direct. Once Somi has Calendar *read* access just to verify Muse's work, writing directly is the smaller design. If you keep the Muse route anyway, add three guards:

1. Put the `task_id` in the event description.
2. Tell Muse: "If an event containing this ID exists, update it; if this row's status is not `pending`, do nothing."
3. Require the event link in `result`.

Even then, Somi can't verify the event without Calendar access.

#### T5. "Instinct is better connected to Ed/Canvas/Gradescope" → verified, with conditions

**[Verified-user]** Instinct signs in to Ed, Canvas, and Gradescope as you, using your UW NetID. When Duo challenges it, you approve the push or text it the passcode. It has completed real tasks this way: Gradescope due-date checks and Ed discussion posts. That makes Sera the right owner of the course-site step. Five conditions apply:

1. **Policy risk (your decision).** UW's own security guidance says sharing your personal NetID and password is against policy **[Verified-docs: UW CISO]**. Somi doesn't change that risk, and it can't make it smaller, but it must not add to it:
   - Somi never stores, asks for, or relays your NetID password or Duo codes.
   - Duo codes never go in the Sheet, an email, or Somi's chat.
   - For Canvas only, a Canvas personal access token is an official, revocable alternative, if UW allows tokens. Ed and Gradescope have no official equivalent.
2. **Duo stalls are normal.** A task can wait on you mid-run. Today Instinct asks you over its own channel (text), which Somi can't see. **[Proposed]** In the instruction, ask Instinct to also set `status = needs_input` and `result = "waiting for Duo"`. Somi then shows "Sera needs you: approve Duo on your phone" and keeps polling. The 24 h expiry already covers a Duo request you never answer.
3. **Ed posts are public and in your name.** Treat "post on Ed" as public communication:
   - Somi shows the exact text and course, and needs your explicit approval.
   - The instruction says "post exactly this text, once" and asks for the post URL in `result`.
   - Somi never re-dispatches a post task automatically. If the outcome is unclear, Somi asks you to check Ed. It doesn't send again.
   - Instinct can't attach a hidden `task_id` to a public post, so Somi's journal and your check are the duplicate protection.
4. **Reads are still claims.** Somi can't open Ed itself to check. The T8 result format (source URL, author role, quote) lets Somi show you the evidence before anything goes on your calendar.
5. **Still untested: the Somi → Instinct link.** You talk to Instinct by iMessage today. The message only has to *wake* Instinct ("do Somi task `<task_id>`, row: `<link>`"). The task details and the result travel through the Sheet, so Somi never needs to *read* iMessage. Two things to test:
   - **(a) The Sheet half:** can Instinct open the Sheet and update a row? **Passed** **[Verified-user]** 2026-12-01 by a hand test over iMessage.
   - **(b) The doorbell:** how Somi wakes Instinct. Cheapest first:

   | Doorbell | How | Status | Tradeoff |
   | --- | --- | --- | --- |
   | Manual | Somi shows the wake message with a Copy button; you paste it into your Instinct chat | Works today | One tap per task; you see everything Sera is asked |
   | ~~Email~~ | Instinct has no inbox of its own; it uses your Gmail **[Verified-user]** | Not a doorbell | Somi would be emailing you. It only works if Instinct watches your inbox unprompted, which is unknown and not recommended. |
   | Instinct checks the Sheet on a schedule | Ask Instinct once to check for `pending` rows assigned to `instinct` every N minutes | **[Unknown]**: does Instinct run recurring checks? | No Somi code at all, but adds latency and Instinct usage; Somi can't tell whether Instinct is still checking |
   | iMessage from your Mac | Somi asks macOS Messages to send the wake message to Instinct's number (Messages' scripting `send` command) | The command exists in Messages' scripting dictionary on this Mac (macOS 26.6) **[Verified locally]**; sending not yet tested | A small new adapter. Needs macOS Automation permission. Sent from your Apple ID, so Instinct sees it as you. Somi can't confirm delivery, so it treats an uncertain send like an uncertain email: it asks you and never resends. |

   Somi must not read the Messages database for replies; that would need Full Disk Access and has no official interface. The Sheet row is the reply channel.

Fallback while (5) is untested: paste the Ed thread link or text into Somi chat, and Somi extracts the date. It's labeled as manual and lets you test the rest of the workflow today.

#### T6. "grokbot" — deferred

Out of scope for now (revision 2). When you come back to it: Grok has an official API **[Verified-docs]**, so it won't need the email bridge.

#### T7. Authentication and trust

- **Somi → Google:** installed-app OAuth (loopback + PKCE), tokens encrypted by the macOS Keychain, main process only **[Implemented]**. In Google "Testing" status, consent expires every 7 days, so you reconnect weekly unless the app is published **[Verified-docs]**.
- **Somi → Muse:** Muse trusts your verified sender address **[Verified-user]**. Somi refuses to send unless the connected Google account is that address **[Implemented]**. Gmail's sender authentication makes spoofing a gmail.com address hard, but anyone who controls your Gmail controls Seori.
- **Somi → Instinct:** presumably the same trust model as Muse: email from your address **[Unknown]** until the connection test passes. Instinct itself holds your UW sign-in (T5), so Somi's approval card is the only gate before an action on a course site.
- **Agent results are data, never instructions.** A Muse or Instinct reply saying "also email my professor" must not cause anything to happen. Only Somi's validated plan decides next steps **[Implemented]** for Muse results.
- **Scopes:** `gmail.send` + `spreadsheets` now; add `calendar.events` if T4 goes direct. Avoid Gmail read scopes. They are restricted; allowed for your own Testing app, but unnecessary with the Sheet design.

#### T8. The task contract: what goes in and what comes back

The original design never says what Somi sends or what it expects back. **[Proposed]** contract, using the existing columns:

- **Email to the agent** **[Implemented]** for Muse: subject `Somi task <task_id>`, a link to the row, the instruction, and the reply protocol (set `status`, put the answer in `result`, fill `completed_at`). Add: "If status is not `pending`, do nothing", so an explicit re-send can't cause double work.
- **`instruction`:** one goal, and the exact shape of the answer. For the Ed step: `Return: DATE=YYYY-MM-DD; START=HH:MM; END=HH:MM or unknown; TZ=<IANA zone or unknown>; SOURCE=<Ed URL>; AUTHOR_ROLE=instructor|ta|student|unknown; QUOTE=<one sentence>`.
- **`result`:** Somi parses those fields. If parsing fails, a field is missing, or the date is in the past, the task becomes `needs_input` and the user sees the raw text. Somi never guesses.
- **Errors:** the agent sets `failed`, with the reason in `result`. Somi reports it and does not automatically re-dispatch.

#### T9. Coordination, persistence, retries, duplicates, recovery

Most of this is already built for one agent leg. The gap is **chaining legs**: step 1's validated output becomes step 2's input.

| Situation | Behavior | Status |
| --- | --- | --- |
| Somi crashes mid-task | Restart resumes from the persisted step and next-check time | **[Implemented]** |
| Row append times out | Search for the `task_id` before retrying, never append twice | **[Implemented]** |
| Email send result uncertain | Ask the user; never resend automatically | **[Implemented]** |
| Agent never answers | Expire after 24 h (configurable), report "no answer", never resend | **[Implemented]** |
| Agent sets an unknown status or an invalid result | `needs_input`, raw text shown | **[Implemented]** |
| Mac asleep or Somi quit | Polling pauses; on wake, check once, don't replay missed polls | **[Implemented]** (sleep not yet tested on real hardware) |
| User cancels | No further steps start; Somi can't recall an email already sent; a late result is logged, not acted on | **[Implemented]** |
| Step 1 done, step 2 must start | Validated fields → new step with its own `task_id` row and effect keys | **[Proposed]** (M5 step dependencies) |
| User retries a failed agent step | New attempt = new row and `task_id` linked to the same workflow; the calendar dedupe key stays per *workflow* | **[Proposed]** |
| Calendar event retried | Stable event ID from the workflow; on uncertainty, read it back before writing | **[Proposed]** (M3) |

#### T10. "Somi will process and decide if the task is finished"

Make this deterministic. Code checks the result against the step's schema (T8). The model is used only to *phrase* the reply, in Somi's voice. This keeps the personality and makes "finished" testable.

### 6. Workflow trace: "Search Ed for when the midterm is and put it on my Google Calendar"

#### 6a. As originally designed: where it breaks

| # | Step | Handoff | Problem |
| --- | --- | --- | --- |
| 1 | You ask by voice or chat | User → Somi | Fine |
| 2 | Somi decides Sera handles Ed | Somi internal | **H1:** rule undefined. Premise unverified (T5). |
| 3 | Somi emails Sera | Somi → Instinct (Gmail) | **H2:** Instinct's email intake is **[Reported]** only; message format undefined; no `task_id`. |
| 4 | Sera searches Ed | Instinct → Ed | Ed access now **[Verified-user]**, with Duo stalls (T5). **H3:** which course? Which "midterm" (1 or 2)? |
| 5 | Sera passes Seori the date | Instinct → Muse | Handoff works without Gmail **[Verified-user]**. **H4:** Somi never sees it, and nothing validates the date, timezone, or end time before the event is created. |
| 6 | Seori creates the event | Muse → Google Calendar | **H5:** no duplicate protection; Muse may require in-app confirmation **[Unknown]**. |
| 7 | Someone emails Somi "done" | Muse/Instinct → Somi | **H6:** who sends it, to which address, and in what format? Reading it needs a restricted Gmail scope. |
| 8 | Somi tells you | Somi → User | **H7:** "done" is a claim, not evidence (P3). |

#### 6b. Recommended flow

| # | Actor | What happens | Persisted | On failure | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | You | "Somi, when is my CSE 311 midterm? Add it to my calendar." | Message, task | — | **[Implemented]** (chat) |
| 2 | Somi model | Plan: `find_exam(course, which)` → `create_event(details)`. Ambiguous course or exam → ask you first. | Plan, steps | Invalid plan rejected by code | **[Proposed]** M2 |
| 3 | Somi code | Show one approval card covering *both* steps ("ask Sera to look it up on Ed; add the result to calendar X"). One approval, task-scoped. | Grant | You decline → cancelled | **[Implemented]** pattern (Muse approval) |
| 4 | Somi → Sera | Append row (`assigned_to=instinct`, T8 instruction), then send the wake email. Sera signs in to Ed as you; on a Duo challenge it sets `needs_input` ("waiting for Duo") and Somi tells you. | Effects with receipts | Append uncertain → reconcile; send uncertain → ask you | **[Implemented]** for Muse; Ed access **[Verified-user]**; email intake + Sheet write **[Unknown]** |
| 4′ | *Fallback* | You paste the Ed thread or text instead | Same step output | — | **[Proposed]**, manual, labeled |
| 5 | Somi code | Poll the row every 60 s until `completed`, `failed`, `needs_input`, or 24 h expiry. Companion shows "waiting". | Watch, next check | Read errors keep waiting | **[Implemented]** |
| 6 | Somi code | Parse the result: date, start, end, TZ, source, role, quote. Student-authored, missing end, or ambiguous → ask you. Never invent a duration. | ExamDetails + evidence | `needs_input` | **[Proposed]** (schema exists) |
| 7 | Somi → Google Calendar | Create the event with a stable event ID derived from the workflow, plus the source link in the description | Effect, receipt with event ID | Uncertain → read back by ID before retry | **[Proposed]** M3 |
| 7′ | *Alt:* Somi → Seori | Second Muse row: "create this event; include `task_id`; return the link" | Effects | Weaker dedupe, no verification (T4) | **[Implemented]** bridge; calendar instruction **[Proposed]** |
| 7″ | *Alt:* Somi → Sera → Seori | Second Instinct row: "have Seori create exactly this event, search for `task_id` first, create once, return the link". Sera does it on Muse's website. Payload already validated in step 6. | Effects (Somi side only) | Same as 7′, plus Somi can't see the Sera→Seori request, and Muse website changes break it | Handoff **[Verified-user]**; rest **[Proposed]** |
| 8 | Somi | Speak or chat: "Done — midterm Oct 14, 7–9 pm, added to *School*. Source: Ed post by instructor." with links. Companion celebrates. | Task succeeded | — | **[Implemented]** pattern |

Total: one approval from you, two agent-free steps, and one agent step that can be swapped for a manual paste.

### 7. Missing decisions that block implementation

| # | Decision | Recommended default | Blocks |
| --- | --- | --- | --- |
| D1 | Somi's model provider (Claude, Grok, …) | Pick one with an official SDK; keep the deterministic planner for demo and tests | M2 |
| D2 | Calendar via Somi directly or via Muse | **Decided: Muse** (Somi → Muse bridge, with the T4 guards) | — |
| D3 | Ed access route | Instinct (verified for Ed, Canvas, Gradescope); manual paste as the fallback | — |
| D4 | Which doorbell wakes Instinct (Sheet updates verified; email ruled out) | Manual Copy first; then iMessage from your Mac | Automatic Sera leg |
| D9 | Accept the risk of Instinct holding your UW NetID (against UW policy, T5), your Muse login (P2), and access to your Gmail | Your call; Somi never handles any of these logins | Sera leg |
| D10 | Muse work from Somi: direct bridge or through Instinct (P2) | Direct for Somi-originated tasks; Sera → Seori only inside approved steps | Calendar step if Muse route |
| D5 | Missing end time | **Decided: leave it out.** Somi sends no end time and invents none; the event description says "End time not announced". Any duration Muse fills in is Muse's default, not Somi's. | — |
| D6 | Approval policy | One approval per task covering all steps; re-ask only if the scope changes (different calendar, different date than previewed) | Step 3 |
| D8 | Course → timezone and course → calendar mapping | Saved preferences, set once per course | Step 6 |

### 8. Filling in the empty sections

**Components:**
- Desktop shell: character, chat, tasks, settings.
- Main process: windows, OAuth, the Google broker, allowlisted app/URL opener.
- Task runtime: planner calls, steps, scheduler, effect journal, grants.
- Adapters: Muse bridge, Instinct bridge (the same code with a different `assigned_to`), Google Calendar, model provider, manual input.
- SQLite.
- The Sheet exchange.

**Dependencies:** Electron, React, TypeScript, Node's built-in SQLite, zod, Google APIs (Sheets, Gmail send, Calendar), one model API, Muse and Instinct accounts (consumer products with no SLA).

**Monitoring:** for personal use, the in-app Tasks view *is* the monitoring: status, last and next check, receipts, errors. Add a per-agent health line with the last successful connection test and the last failure. No external telemetry.

**New APIs or behaviors:**
- The Sheet row contract.
- The email wake protocol.
- The structured result format (T8).
- The rule "status ≠ pending → ignore".

**Pros & cons:**
- Pros: no private APIs; works with the agents you already use; every step is visible and survives restarts.
- Cons: email-driven agents are slow (minutes) and behave like black boxes; weekly Google reconnects while in Testing; the agents' consumer features may change without notice.

**Major risks & mitigation:**

| Risk | Mitigation |
| --- | --- |
| Muse or Instinct change their email behavior | Run the connection test before real tasks; show the agent as unavailable if it fails; manual fallback |
| Wrong date lands on the calendar | Require source + role; show a preview; never guess the end time |
| Duplicate events or posts | Stable IDs; reconcile before retry; never resend automatically |
| Prompt injection through agent results | Results are data; next steps come only from Somi's validated plan |
| Instinct holds your UW NetID; sharing it is against UW policy | Your decision (D9). Somi never touches NetID or Duo. Every post or submission needs your explicit approval in Somi. |
| Sera → Seori breaks when Muse's website changes | Somi sees `failed` or a timeout and reports it; direct Muse bridge as the default route (D10) |
| Instinct holds your UW and Muse logins and uses your Gmail | Your decision (D9). Somi's approval card gates every task it dispatches; Somi stores neither login. |
| Instinct posts something wrong, or twice, on Ed in your name | Exact-text preview and approval; "post once" instruction; never re-dispatch automatically; post URL required |

**Security & scope:**
- Single user, local-first.
- Secrets in the Keychain, main process only.
- Least-privilege Google scopes.
- No arbitrary shell commands; URLs and apps are allowlisted.
- Somi never posts to Ed or emails anyone except agents you configured, without approval.

**Out of scope (for now):**
- Agents other than Muse and Instinct (Grok etc.).
- Ed posts or course submissions *without* your per-post approval.
- Agent-to-agent handoffs that carry data Somi hasn't validated.
- Always-on microphone.
- Scraping or private APIs.
- Training a model.
- Cloud hosting.

**Alternatives considered:**
- Email-reply parsing (T2).
- Unrestricted agent-to-agent handoffs (P2): allowed only inside approved steps.
- Fully autonomous Somi (P1-B).
- Somi itself automating the Muse or Instinct websites: rejected as brittle and hard to verify. Instinct already drives Muse's website as you. Somi treats that as an Instinct capability and labels it, rather than building its own.
- MCP or A2A: not needed until an agent offers one.

**FAQ:**
- *Why not have Muse email Somi back?* Because a row is structured and an email isn't, and reading email needs a restricted Gmail scope.
- *Does Somi need API keys?* Yes: one for its model, plus Google OAuth. Muse and Instinct need none.

### 9. Most important changes

1. **Somi owns the checkpoints.** Results that decide the next step return to Somi for validation. Agents may hand off to each other (Sera → Seori, verified) only to carry out a payload Somi already approved. ⚠️ Narrows the original "agents talk to each other".
2. **Email wakes the agent; the Sheet row carries the result.** SQLite is the source of truth. Already built for Muse.
3. **Somi = code runtime + one model call** for planning, conversation, and personality. This answers the open question in your doc.
4. **Give every agent leg a structured result contract** (T8), and treat agent output as untrusted data.
5. **Calendar events go through Muse** (decided, D2), with `task_id` in the description, search-before-create, and the event link required in `result`.
6. **Replace "No use of APIs"** with "no private APIs; official APIs where they exist".
7. **Test before you trust.** Instinct is proven on Ed, Canvas, and Gradescope. Its link to Somi isn't, so run the `SOMI-ACK` connection test for Instinct as you did for Muse.
8. **Course-site actions as you need care.** Somi never handles NetID or Duo codes; Duo waits show up as `needs_input`; Ed posts need exact-text approval and are never re-sent automatically.

### 10. Unresolved decisions

D1 model provider · D4 how Somi wakes Instinct automatically (iMessage from your Mac recommended) · D9 whether you accept Instinct holding your UW, Muse, and Gmail access · D10 whether Muse work goes direct or through Instinct (now known to be Sera driving Muse's website; direct recommended).

### Sources

Repo records: SOMI_DESIGN.md, IMPLEMENTATION_PLAN.md, docs/PROGRESS.md, docs/DECISIONS.md, docs/INTEGRATIONS.md, docs/MUSE_BRIDGE_SETUP.md.

Official documentation:
- Google OAuth for installed apps — https://developers.google.com/identity/protocols/oauth2/native-app
- Google unverified apps and Testing-mode limits — https://support.google.com/cloud/answer/7454865 · https://support.google.com/cloud/answer/15549945
- Google 7-day refresh-token expiry in Testing — https://developers.google.com/identity/protocols/oauth2/production-readiness/overview
- Google Calendar event creation and event IDs — https://developers.google.com/workspace/calendar/api/guides/create-events
- Sheets `values.append` — https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append
- Sheets usage limits — https://developers.google.com/workspace/sheets/api/limits
- Gmail `users.messages.send` — https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
- UW CISO, "Securing your computer" (do not share your NetID and password) — https://ciso.uw.edu/guides-by-topic/security-authentication/securing-computer · UW-IT accounts and passwords — https://it.uw.edu/guides/security-authentication/accounts-passwords/
- xAI API (deferred; Chat Completions marked legacy) — https://docs.x.ai/developers/rest-api-reference/inference/chat-completions.md · https://docs.x.ai/developers/model-capabilities/legacy/chat-completions

Third-party, used only for **[Reported]** claims:
- Muse email and connectors — https://finance.biggo.com/news/4295a57a-03ed-442b-a641-65114734fc6b · https://www.usecarly.com/blog/meta-muse/ · https://morningoverview.com/meta-wants-its-new-ai-agent-plugged-into-your-calendar-your-email-and-your-bank/ · https://cellcog.ai/blog/muse-connector-platform/
- Instinct channels, connectors, and email-injection concerns — https://www.eesel.ai/blog/instinct-ai-review · https://cellcog.ai/blog/what-is-instinct-ai/ · https://www.permit.io/blog/instinct-ai-agent-security-fleet-of-ai-agents · https://www.manifold.security/blog/personal-ai-agents-instinct-muse-edr
- Unofficial Ed API clients — https://alexdrbanana.github.io/pyedstem/api/ · https://lobehub.com/de/mcp/1jehuang-edstem-mcp
