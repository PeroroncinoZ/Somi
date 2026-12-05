# Manual regression checklist

Run this on the installed `/Applications/Somi.app` after a rebuild, before relying on it. Automated checks (`npm run typecheck`, `lint`, `test`, `build`, `test:e2e`, `package`) come first; these cover what automation can't see on a real Mac.

**Rules:**
- Use only your own test resources: a test calendar, a test row in the task sheet, your own phone as Sera's handle.
- Never post to a real course or message anyone else.
- Write down the date, build version and result for each item.

## 0. Install and launch
- [ ] `npm run package` ends with "Signature verified" and "Matching somi_images/images/art copies: 0".
- [ ] Copy to /Applications. The first open works; after a Gatekeeper prompt, Control-click → Open works.
- [ ] Quit from the menu bar and reopen. Settings (display mode, chat style) are unchanged.
- [ ] Restart the Mac and open Somi again. History and settings are intact.
- [ ] The first launch of a fresh install shows the setup checklist. Done closes it, and it doesn't come back by itself.

## 1. Chat
- [ ] Demo mode: "Show a demo exam task" runs to a DEMO receipt, and the companion's face follows it.
- [ ] Live mode with a Claude key: a free-form question gets a reply in Somi's voice.
- [ ] The Claude key removed: Settings says so, and fixed commands still work.

## 2. Voice
- [ ] Hold ⌥Space, speak, release. The transcript goes through chat. The microphone prompt names **Somi** with Somi's sentence, not "Electron".
- [ ] Hold the mic button in chat. The same result.
- [ ] With Safari or VS Code focused, hold ⌥Space, speak, release. Recording ends within 2 s (D-067: silence or the release).
- [ ] Press ⌥Space, speak, then press ⌥Space again (no holding): it stops and sends.
- [ ] Press ⌥Space and say nothing: about 8 s later it stops with "I didn't hear anything", and nothing is sent.
- [ ] Speak replies on: the reply is spoken in the chosen voice, and Esc stops it.
- [ ] With the ElevenLabs key removed, typing still works and Voice says "unconfigured".

## 2a. Reply language (D-076)
- [ ] Settings → Voice shows "Replying in: English (auto)".
- [ ] Hold push-to-talk and ask something in Spanish ("¿Qué tareas tengo esta semana?"). Somi answers in Spanish, spoken too, and Settings says "Replying in: Spanish (auto)".
- [ ] Say "ok" in English: it stays Spanish. Say a full English sentence: it switches back to English.
- [ ] Type a full French sentence: the reply is French. Type "ok" or paste a link: still French.
- [ ] Any Sera/Seori row from these turns is in English and ends "Reply in English."
- [ ] Reset to English works. Set "Always reply in: German", then type in Spanish: the reply is German and the setting doesn't change.
- [ ] Quit and reopen Somi: the reply language is kept.

## 2b. "Hey Somi" (D-068)
- [ ] Settings → Voice: "Listen for 'Hey Somi'" is off on a fresh install. Turning it on shows the explanation first. "Not now" leaves it off.
- [ ] On: macOS asks for the microphone if it never has. The blue "Hey Somi" badge shows on Somi, ● shows in the menu bar, and Settings says "Listening…".
- [ ] Say "Hey Somi, what's due this week?" from your normal seat. A chime plays, Somi shows "Mic on", it stops about 1.5 s after you finish, and the request appears in chat.
- [ ] Say "Hey Somi" and then nothing: about 8 s later nothing is sent.
- [ ] Normal conversation, a video and music for 10 minutes: no false starts at Medium. Note any, and try Low.
- [ ] Speak replies on: Somi's own spoken reply (even one containing "Somi") never starts a recording.
- [ ] Character → Hidden: the badge and the ● go away and Settings says paused. The orange macOS mic dot goes off.
- [ ] Lock the screen, then unlock: it pauses, then resumes. Same for sleep and wake.
- [ ] Hold ⌥Space while it's on: push-to-talk works and the wake word doesn't interrupt.
- [ ] Menu bar → "Turn off 'Hey Somi'": the mic closes (the orange dot goes off).
- [ ] Settings shows the CPU while listening: detector plus companion window under 5% of one core.

## 2c. Routing (D-069)
- [ ] Settings → Routing lists the defaults. "Try a request" with "what's due on gradescope" says Sera; "when are office hours" says the model decides.
- [ ] Add "office hours" → Sera. "When are office hours for CSE 311?" in chat creates a Sera task. If the model had picked Seori, the task's activity shows "Routed to Sera…".
- [ ] "Ask Seori to check my Canvas grades" stays with Seori, and the activity says it was kept because you named it.
- [ ] "Catch me up: today's calendar and the top news" creates one Seori task (one row), not two.
- [ ] Somi never asks you which agent to use.
- [ ] Run `ANTHROPIC_API_KEY=… npm run eval:routing` in your own terminal and record the pass rate in PROGRESS.

## 1b. Settings bar (D-073)
- [ ] Settings shows the bar: General, Connections, Sera & Seori, Voice, Automation, Focus, Desktop, Data & privacy. Each group shows only its own settings, and the bar stays at the top while you scroll.
- [ ] Pick Automation, switch to Chat and back: still Automation. Agents → the settings link opens Sera & Seori.

## 2d. Routines (D-070)
- [ ] Settings → Routines lists the two examples, both off and "not approved".
- [ ] Edit "Update me on today", save ("Save and approve these steps"; each step shows its tier) and turn it on. Type "update me on today": the reply says it's running; Tasks shows the routine with a Sera child and a Seori child; the sheet gets exactly two rows (Sera's with Gradescope/Canvas/Ed sections, Seori's with Calendar/News); one iMessage, one email.
- [ ] Nothing is said when only one of them answers. When both have answered, Somi replies once with a summary and the ✓ evidence lines.
- [ ] Say it with a typo ("update me on todya") or with "Hey Somi, …" first: it still runs. "Can you update me on today please" does not; it's planned as usual.
- [ ] Set the deadline to 5 minutes and let Sera be slow: a partial reply names Sera, then a follow-up comes when she answers. No row is added twice.
- [ ] Quit Somi while the routine waits and reopen it: it continues, with no duplicate rows or replies.
- [ ] Cancel the routine in Tasks: its unfinished children are cancelled, and the message lists what was already sent.
- [ ] Change one step and press Cancel: still "on". Change a step via Save: approved again. The routine never runs a changed step without a Save.
- [ ] Edit "wake up daddy's home" with your playlist and pages, save, turn it on and say it: Spotify plays and the apps and pages open, with no extra "done" message.

## 2e. Bank viewing and money actions (D-075)
Never approve a real money action while testing. Use Cancel on any money card.
- [ ] "What's my checking balance?": a Sera task runs with no approval card ("read-only, no approval needed"). Sera's row ends with the no-numbers sentence (no account, routing or card numbers, passwords or codes).
- [ ] "Show my payments this month" and "any deposits this week?": the same, no card.
- [ ] Turn on "Run tasks without asking me". "Pay my credit card bill": the task waits with a card headed **Money action, always asks**, naming the credit card bill. No row is written and no iMessage goes out. **Cancel it.**
- [ ] "Send $20 to Alex on Zelle": the card says "Amount: $20. To: Alex." **Cancel it.**
- [ ] Settings → Routines: add a Sera step "pay my credit card bill" and save. It's refused ("money actions always ask").
- [ ] Turn "Run tasks without asking me" off again if you don't want it.

## 3. Muse (Seori)
- [ ] "Test Muse connection" adds a row to the task sheet and sends one email. Seori answers, and Somi shows the verified result.
- [ ] Cancel a running Muse task: the report lists what already went out.

## 4. Instinct doorbell (Sera)
- [ ] Manual doorbell: Copy, then send it yourself, then "I sent it". Sera's row completes.
- [ ] iMessage doorbell (your own handle): the first send shows the macOS "Somi wants to control Messages" prompt with Somi's sentence. After you allow it, exactly one message is sent per task.

## 5. Heads-ups
- [ ] Heads-ups on and a new row in the Heads-ups tab: it shows once as Sera's bubble and isn't spoken.

## 6. Course date → calendar
- [ ] "When is my <test course> midterm? Put it on my calendar" with your test calendar set: Sera finds it, Somi validates it, Seori adds one event, and the event link shows.
- [ ] Ask again: no duplicate event.

## 7. Open an app
- [ ] "Open TextEdit", "open vs code" and "open settings" open the right app.
- [ ] "Open microsoft" (or another ambiguous name): Somi asks which one.
- [ ] "Open Photoshop" when it isn't installed: Somi says it can't find it.
- [ ] Settings → Desktop → Refresh app list: the count changes after you install or remove an app.

## 8. Private window
- [ ] "Open a private window with example.com in chrome": a Chrome **incognito** window opens on example.com.
- [ ] "Open a private window": a blank private window opens in the default browser, or the one chosen in Settings → Desktop.
- [ ] "Open example.com in incognito in Safari": Somi says Safari isn't supported, offers a normal window, and nothing opens.
- [ ] The Tasks view and the Agents board say "Open a private window in …", with no address.

## 8b. Spotify (D-065)
- [ ] Settings → Spotify: paste your developer app's Client ID, then Connect. The browser sign-in returns "Somi is connected to Spotify".
- [ ] "Play <one of your playlists>": the first time, macOS asks whether Somi may control Spotify. After you allow it, Spotify opens and plays that playlist.
- [ ] A name matching two of your playlists: Somi asks which one, and nothing plays.
- [ ] Paste a Spotify playlist link after "play": it plays, even in demo mode.
- [ ] Deny Automation (System Settings → Privacy & Security → Automation): Somi says where to allow it, and doesn't claim it's playing.

## 8c. Focus guard (D-074)
Use a harmless site (example.com) and Chrome. Remove the rules afterwards.
- [ ] Settings → Focus: add example.com, "Daily limit", 1 minute. The rule shows "example.com: 1 min a day"; polling says on.
- [ ] Open example.com in Chrome. The first time, macOS asks whether Somi may control Chrome; allow it. Settings → Focus shows Chrome as allowed.
- [ ] After about a minute: a bubble, and a spoken line if "Speak scoldings aloud" is on.
- [ ] About 30 s later the blocking screen covers the Chrome window (on the display Chrome is on). Switch to another app: it goes away. Come back: it returns within about a second.
- [ ] "5 more minutes": the screen goes, and returns after 5 minutes. After two, the button says none are left.
- [ ] "I need it for school": type a reason, Unlock. The site is usable for 15 minutes.
- [ ] Close tab closes the example.com tab and nothing else. Switch to another tab first and press it: it says the tab moved on.
- [ ] Repeat in a full-screen Chrome window (green button): the screen shows over it.
- [ ] Repeat in an incognito window: it works, and Activity has no "Blocked example.com" entry. In a normal window Activity says "Blocked example.com".
- [ ] Hide Somi: no bubble, voice or screen while hidden.
- [ ] Deny Automation for Chrome (System Settings → Privacy & Security → Automation): Settings → Focus says where to allow it; nothing else breaks.
- [ ] Start a 30-minute focus session with example.com. Try to remove the rule, raise the limit or end the session, in Settings and by asking Somi: each is refused with the end time. Adding a rule works.
- [ ] Say "block youtube.com on weekdays 9:00-17:00" to Somi: the rule appears with that schedule.
- [ ] Export diagnostics: no domains or reasons. Delete all Somi data removes the rules.

## 9. Launch at login
- [ ] Settings → Setup and data → "Open Somi when I log in". Log out and back in, and Somi opens. If macOS asks, approve it in System Settings → General → Login Items.
- [ ] Turn it off, log out and in, and Somi doesn't open.

## 10. Delete data and diagnostics
- [ ] Export diagnostics, then open `diagnostics.json`. There are no keys, emails, phone numbers, sheet IDs, chat text or agent results.
- [ ] Delete all Somi data…:
  - [ ] The native dialog explains what is removed and what isn't undone. Cancel changes nothing.
  - [ ] Confirm: Somi restarts with an empty chat, default settings, no keys, Google disconnected and the setup checklist showing.
  - [ ] The character art is still there.
- [ ] Your test calendar event and sheet rows from earlier checks are still there (not undone, as stated).

## 11. Unconfigured is truthful
- [ ] On a fresh install, each Settings → Connections row says unconfigured or demo, and nothing claims success.
- [ ] Each integration works on its own: voice without Google, Muse without voice, and so on.
