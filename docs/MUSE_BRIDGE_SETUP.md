# Muse bridge: local setup and first connection test

Everything here happens on your Mac, in your browser and in Somi. Never paste a client secret, token, or code into chat, an issue, or a commit.

## 1. Create a Google OAuth client (one time, about 10 minutes)

In [Google Cloud Console](https://console.cloud.google.com/), signed in as the account Muse has verified:

1. Create a project (or pick one), for example "Somi personal".
2. **APIs & Services → Library**: enable **Google Sheets API** and **Gmail API**.
3. **Google Auth Platform** (labeled "OAuth consent screen" in some consoles):
   - Branding: app name "Somi", with your email as the support and developer contact.
   - Audience: User type **External**, publishing status **Testing**, and add **your own address** under Test users.
   - Data access: add the scopes `.../auth/spreadsheets` and `.../auth/gmail.send`. Somi also asks for `openid` and `email`.
4. **Clients → Create client → Application type: Desktop app**, name it "Somi desktop", and click **Download JSON**.

Keep that file in your Downloads folder for now. Somi imports and encrypts it; you can delete the download afterwards.

Note: in Testing status, Google expires the authorization after 7 days. Somi will then ask you to reconnect, and pending checks wait for that rather than failing silently.

## 2. Connect Somi

1. `npm run build && npm start`. Use `npm start`, not `npm run demo`, which forces demo mode.
2. **Settings → Mode → Live**, then **Relaunch to apply**. The banner changes to "Live mode — actions need approval".
3. **Settings → Google account → Import OAuth client file…** and choose the downloaded JSON. Somi stores it encrypted with a key held in your macOS Keychain. macOS may ask whether Somi (shown as "Electron" in development) may use its Keychain item; allow it.
4. **Connect Google…** opens your browser.
   - Sign in with the Muse-verified account.
   - Google will warn that the app is unverified, because it's your own unpublished app. Choose *Advanced → Go to Somi*.
   - Allow both Sheets and Gmail-send access, then return to Somi. Settings shows the connected address.

## 3. Configure the bridge

In **Settings → Muse bridge**:

1. Paste the "Somi Task Queue" spreadsheet link and click **Check sheet**. Somi finds the tab whose header is exactly `task_id | assigned_to | instruction | status | result | completed_at`.
2. Enter Muse's email address, the one you emailed in your own test.
3. Enter your Muse-verified address. It must equal the connected Google account, or Somi refuses to send.
4. Click **Save**.

## 4. Run the harmless connection test

1. Click **Prepare connection test**, or type `Test Muse connection` in chat. Nothing is sent yet.
2. In **Tasks**, read the approval card. It names the sheet, both addresses, and the instruction: write a one-time `SOMI-ACK-…` code to this row only and take no other action. Click **Approve and send**.
3. Somi adds the row, emails Muse, and shows "Waiting" with the next check time. You can close the chat window, or quit and relaunch; checking resumes.
4. When Muse writes the code and sets status to completed, the task shows **Done** with the result. The chat says "Muse connection test passed".

If something needs you (Muse asked a question, an unrecognized status, or the email couldn't be confirmed), the task card shows exactly what happened and the allowed choices.

After the test, tell me in chat that it finished. Don't include any secrets. I'll read the local task record, which contains no credentials, and record the result in docs/INTEGRATIONS.md.

## Disconnecting

**Settings → Google account → Disconnect & revoke** revokes the grant at Google and deletes local tokens. You can also remove Somi at https://myaccount.google.com/permissions. Deleting Somi's task history never deletes sheet rows or emails.
