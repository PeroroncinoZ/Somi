# Course date → calendar: live test

This test checks the whole chain once. You ask Somi for a real upcoming course date; Sera looks it up on Ed, Canvas or Gradescope; Somi checks the answer; Seori adds it to a **separate test calendar**; Somi shows you the link. Use a test calendar so nothing lands on your real one.

## Before you start
- Somi runs the current build: quit it, then `npm run build && npm start`. It must be in live mode, with the Claude key set (docs/MODEL_SETUP.md).
- Seori (Muse) and Sera (Instinct) are both set up and have passed their connection tests (Settings → Muse bridge and Instinct doorbell).
- Pick a **real, upcoming** date that's posted on Ed, Canvas or Gradescope, for example a midterm or a homework due date in one of your courses. A past date is rejected by design.

## 1. Create the test calendar (once)
1. Open Google Calendar in your browser. Next to **Other calendars**, click **+** → **Create new calendar**.
2. Name it **Somi Test** and click **Create calendar**.
3. Use the Google account that Muse uses for your calendar.

## 2. Tell Somi which calendar to use
1. Go to **Settings → Calendar for Seori's events**, type `Somi Test` exactly as it appears in Google Calendar, and click **Save**.
2. With a saved calendar, a date from an instructor or TA post with a start time is added **without asking**, and you get a callout. Anything else shows a preview first.
   - To see the preview card on your first run, leave this field empty instead. Every event then asks first.

## 3. Run it
1. In chat, ask something like:
   `When is my CSE 311 midterm 1? Put it on my calendar.`
   Use your real course and item.
2. Somi replies with one line saying it's running: Sera looks it up first (read-only), and Somi checks the answer before anything is added.
3. **Sera's step:** a row assigned to `instinct` appears, asking for one answer line (`DATE=…; START=…; …`). The doorbell wakes Sera; with the manual doorbell, send the wake message yourself.
4. **Somi's checks.** One of these happens:
   - **Everything checks out and the calendar is saved:** Seori's row appears right away (step 5).
   - **A preview card:** it shows the exact event (title, date, start, "not announced" end, time zone, calendar, location) and the source, author role and quote. Click **Approve and add to calendar**, or Cancel.
   - **"Sera's answer didn't check out"**, "No start time announced", or "Already on your calendar": read the reason. Sera's raw answer is shown as untrusted text. Somi never guesses.
5. **Seori's step:** a row assigned to `muse` appears and Somi emails Seori. Open the row: the instruction starts with "Somi calendar task SOMI-…", names the calendar `Somi Test`, and the description includes "End time not announced" (if no end was posted), the source link, the quote and the task ID.
6. **Done:** the chat says `Added "<course> <item>" on "Somi Test": <date and time>. End time not announced.`, then the source and its author role, then `Event: https://www.google.com/calendar/event?eid=…`. Click the link: the event should be in **Somi Test**, at the posted local time.

## 4. Optional: duplicate protection
Ask the same question again. When Sera reports the same date, Somi says it's already on your calendar (with the link) and asks before adding another. Click **Cancel**. Check that Somi Test still has exactly one event.

## What can go differently

| You see | Meaning | What to do |
| --- | --- | --- |
| "Sera's answer didn't check out" | The answer line was missing, malformed, stale, past or conflicting | Read the raw text. Cancel, then ask again (perhaps more specifically). |
| "No start time announced" | The source gives a date only | Choose **Add it as an all-day event**, or cancel. |
| "Check your calendar" | Seori finished but gave no event link | Look in Somi Test. If the event is there, click **I see it in my calendar**. Somi never asks Seori again on its own. |
| "Sera is waiting for Duo" | Instinct hit a Duo prompt | Approve Duo on your phone, then **I approved Duo — keep checking**. |

## After the test
Tell me how it went. I'll read the local records (task steps, grants, and the `calendar_workflows` row; no credentials) and record the result in docs/INTEGRATIONS.md. Delete the test event, or the whole Somi Test calendar, whenever you like. Somi never deletes events itself.
