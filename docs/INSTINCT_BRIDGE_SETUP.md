# Instinct bridge: manual live test

This test checks the whole path once: Somi adds a row, you message Instinct, Instinct fills in the row, and Somi reads the result. It's harmless. Instinct writes a one-time code to one row and does nothing else.

Never put your NetID password, a Duo code, a client secret, or a token in chat, the sheet, an issue, or a commit. Somi never asks for them.

## Before you start

- Somi is in live mode with Google connected (steps 1–2 of docs/MUSE_BRIDGE_SETUP.md).
- **Settings → Muse bridge** has the Somi Task Queue spreadsheet and tab saved. Instinct uses the same sheet. It doesn't need the Muse email fields.
- Settings → Connections shows **Instinct (manual message + Google Sheet)** as `live`.

## Run the test

1. Click **Prepare Instinct test** in Settings, or type `Test Instinct connection` in chat. Nothing is written yet.
2. In **Tasks**, read the approval card. It names the sheet, says the row is assigned to `instinct`, and says Somi sends nothing to Instinct. Click **Approve and add the row**.
3. Somi adds the row and reads it back. The task then shows **MESSAGE FOR INSTINCT · YOU SEND IT**:
   `Somi task SOMI-…. Row: https://docs.google.com/… — follow the instruction in that row. Somi reads only that row, not replies here: …`
4. Optional: open the row and check that `assigned_to` is `instinct`, `status` is `pending`, and the instruction starts with "Somi task … for Instinct. Rules:".
5. Click **Copy**. Paste the message into your iMessage chat with Instinct and send it.
6. Back in Somi, click **I sent it — start checking**. The task shows "Waiting" with the next check time. You can close the chat window or quit; checking resumes on relaunch.
7. When Instinct writes the `SOMI-ACK-…` code and sets status to `completed`, the task shows **Done**, and the chat says "Instinct connection test passed".

## What can happen instead

| You see | Meaning | What to do |
| --- | --- | --- |
| Instinct replies in Messages with a question instead of updating the row | Somi can't see chat replies; it keeps checking a `pending` row | Answer Instinct in Messages (or paste the row's instruction), then Instinct can update the row. The row and wake message now ask Instinct to put questions in the row as `needs_input`. |
| "Sera is waiting for Duo" | Instinct set `needs_input` with "waiting for Duo" | Approve Duo on your phone, then click **I approved Duo — keep checking** |
| "assigned to "…", not Instinct" | Someone changed `assigned_to` | Somi won't accept that row's result. Cancel the task. |
| Unrecognized status, or the code is wrong | Instinct wrote something unexpected | Look at the row. Then choose **Check again** or cancel. |
| "No result from Instinct within 24 h" | Nothing came back | Somi stopped and resent nothing. The row is unchanged. |

Somi never sends the wake message again on its own. If Instinct didn't get it, you can message Instinct again yourself while the task is still waiting. The task title has the task ID, and the task's Sheets receipt links to the row. The row rules mean a second message can't make Instinct redo a row that's already past `pending`.

## After the test

Tell me in chat whether it passed. Don't include any secrets. I'll read the local task record (`SELECT status, output_json FROM tasks WHERE kind = 'instinct_connection_test'` in the data directory's `somi.db`, which holds no credentials) and record the outcome in docs/INTEGRATIONS.md.

## Automatic doorbell (iMessage from this Mac): live test

This replaces Copy + "I sent it" with Somi sending the same wake message through the Messages app on your Mac. It's opt-in. Somi never reads your messages; Instinct's answer still comes back only through the sheet.

### Set it up
1. Run the current build: quit Somi, then `npm run build && npm start`.
2. Make sure Messages on this Mac is signed in to iMessage and you can text Instinct from it.
3. **Settings → Instinct doorbell**: choose **iMessage from this Mac**, enter Instinct's handle (the phone number or email you text it at), and click **Save**. Connections should show **Instinct (iMessage + Google Sheet)** as `live`.

### Run the test
1. Type `Test Instinct connection` in chat (or click **Prepare Instinct test**).
2. In **Tasks**, read the approval card. It names Instinct's handle and says the message is sent from your Messages account. Click **Approve, add the row and send**.
3. **First time only:** macOS asks whether the app may control Messages. In development it may name "Electron" or "osascript" rather than Somi. Click **Allow**. If you take longer than 90 seconds, the task asks you whether the message went out. Check Messages and answer.
4. Check your Messages conversation with Instinct. You should see exactly one message: `Somi task SOMI-…. Row: https://docs.google.com/… — follow the instruction in that row. Somi reads only that row, not replies here: …`
5. The task shows "Waiting", with a receipt reading **SENT VIA MESSAGES · DELIVERY NOT CONFIRMED**. When Instinct writes the code, it shows **Done** and the chat says "Instinct connection test passed".

### If something goes differently

| You see | Meaning | What to do |
| --- | --- | --- |
| "Somi did not send the iMessage: macOS did not allow Somi to control Messages…" plus the Copy box | You clicked Don't Allow, or permission was revoked | Send it yourself with Copy → "I sent it". To enable automatic sending later: System Settings → Privacy & Security → Automation → allow it to control Messages. |
| "…no connected iMessage account…" or "…couldn't find Instinct's handle…" plus the Copy box | Messages isn't signed in, or the handle doesn't match | Fix it in Messages or Settings; for this task, use Copy → "I sent it". |
| "Somi could not confirm whether the iMessage to Instinct was sent" | An error or timeout at the send itself | Look in Messages. Then choose **It was sent — start checking**, **It was not sent — send again**, or **Copy and send manually**. Somi never resends by itself. |

After the test, tell me whether it passed. I'll read the task record (`SELECT status, output_json FROM tasks WHERE kind = 'instinct_connection_test' ORDER BY created_at DESC LIMIT 1`, plus that task's `bridge.send_imessage` effect) and record the outcome. To go back to manual, set the doorbell to **Manual** in Settings.

## Heads-ups tab (Sera speech bubbles, D-052)

When Instinct texts you a heads-up, it also adds a row to a **Heads-ups** tab in the Somi Task Queue spreadsheet, and Somi shows it as a Sera speech bubble. You confirmed on 2026-12-02 that Instinct already does this.

**Tab setup:** a tab named `Heads-ups` whose first row is exactly `time | title | details | source`.

**Standing instruction for Instinct** (send once; it already follows a version of this):
> Whenever you text me a heads-up, also add one new row to the "Heads-ups" tab of the Somi Task Queue spreadsheet: time = when you sent it (ISO 8601 with a time zone, e.g. 2026-12-02T14:05:00-08:00); title = a short headline; details = one or two sentences; source = the https link it came from, or blank. Add rows only; never edit or delete earlier rows, and never touch other tabs. Never put passwords, Duo codes or other secrets in it.

**Turn it on in Somi:** Settings → **Sera heads-ups** → **Check tab** (it should report the expected header) → tick **Show Sera's heads-ups**. The first check records the rows already there without showing them. After that, each new row appears as a bubble ("Sera says …") and a chat line marked UNTRUSTED TEXT, and in the Agents tab. Somi only reads the tab. It never acts on heads-up text and never sends it to the model.

**Quick test:** add a row by hand with the current time, e.g. `2026-12-02T15:00:00-08:00 | Test heads-up | Somi should show this once | https://example.com`. Within a minute you should see one bubble. It never shows again, even after a relaunch.

