# Project Somi — Integration Access Record

No credentials or private course content are recorded here. Status values: verified-live / demo-only / manual / blocked / unsupported.

As of M0/M1 no live integration has been attempted and no external request has been made. Every entry below is a planning status, not a test result.

## Instinct
Product / account type: Instinct workspace (https://app.instinct.com/workspace), user-supplied.
Required capability: Somi submits a job, polls its status, retrieves a structured result, and cancels it if supported.
Official documentation or authorized observation: none found or exercised yet.
Authentication mechanism: unknown.
Submit / status / result interface: unverified. No endpoints are assumed.
Cancellation and reconciliation behavior: unknown.
Permission and rate-limit constraints: unknown.
Test performed and observed result: none.
Status: unsupported (adapter disabled; shown as such in Settings → Connections).
Remaining blocker and next useful action: in M4, look for official developer or API documentation for an inbound task API. Do not automate the chat UI.

## Muse
Product / account type: Muse (https://muse.ai/, docs https://platform.muse.ai/docs).
Required capability: the same as Instinct (submit/status/result/cancel from Somi).
Official documentation or authorized observation: connector documentation exists (outbound connectors from Muse). This does not show that Somi can dispatch jobs to Muse.
Authentication mechanism: unknown for inbound use.
Submit / status / result interface: unverified.
Cancellation and reconciliation behavior: unknown.
Permission and rate-limit constraints: unknown.
Test performed and observed result: none.
Status: unsupported (adapter disabled).
Remaining blocker and next useful action: in M4, check the platform docs for an inbound job API and record findings here.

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
Status: unconfigured. The demo uses a simulated calendar (`src/adapters/demo-calendar.ts`).
Remaining blocker and next useful action: M3.

## Language model provider
Status: unconfigured. Demo mode uses a deterministic planner (`src/agents/demo-planner.ts`) and makes no model requests. A provider adapter arrives in M2.
