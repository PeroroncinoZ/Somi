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
   `Somi task SOMI-…. Row: https://docs.google.com/… — follow the instruction in that row.`
4. Optional: open the row and check that `assigned_to` is `instinct`, `status` is `pending`, and the instruction starts with "Somi task … for Instinct. Rules:".
5. Click **Copy**. Paste the message into your iMessage chat with Instinct and send it.
6. Back in Somi, click **I sent it — start checking**. The task shows "Waiting" with the next check time. You can close the chat window or quit; checking resumes on relaunch.
7. When Instinct writes the `SOMI-ACK-…` code and sets status to `completed`, the task shows **Done**, and the chat says "Instinct connection test passed".

## What can happen instead

| You see | Meaning | What to do |
| --- | --- | --- |
| "Sera is waiting for Duo" | Instinct set `needs_input` with "waiting for Duo" | Approve Duo on your phone, then click **I approved Duo — keep checking** |
| "assigned to "…", not Instinct" | Someone changed `assigned_to` | Somi won't accept that row's result. Cancel the task. |
| Unrecognized status, or the code is wrong | Instinct wrote something unexpected | Look at the row. Then choose **Check again** or cancel. |
| "No result from Instinct within 24 h" | Nothing came back | Somi stopped and resent nothing. The row is unchanged. |

Somi never sends the wake message again on its own. If Instinct didn't get it, you can message Instinct again yourself while the task is still waiting. The task title has the task ID, and the task's Sheets receipt links to the row. The row rules mean a second message can't make Instinct redo a row that's already past `pending`.

## After the test

Tell me in chat whether it passed. Don't include any secrets. I'll read the local task record (`SELECT status, output_json FROM tasks WHERE kind = 'instinct_connection_test'` in the data directory's `somi.db`, which holds no credentials) and record the outcome in docs/INTEGRATIONS.md.
