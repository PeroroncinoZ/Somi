# Somi's model (Claude Haiku 5.5): setup and live test

Somi uses Claude Haiku 5.5 to understand free-form requests in live mode. Fixed commands ("Test Muse connection", "Ask Sera to …") work without it. Each message costs one planning call, and each finished agent task costs one short phrasing call. Haiku 5.5 is the cheapest current Claude model.

Never paste the key into chat, an issue, a commit or a screenshot.

## 1. Create a key (once)

1. Go to https://console.anthropic.com and sign in.
2. Make sure the account has billing or credits set up. API usage is billed separately from any Claude subscription.
3. **API keys → Create key.** Name it "Somi desktop", then copy it. It starts with `sk-ant-`.

## 2. Add it to Somi

1. Quit Somi, then `npm run build && npm start`. Somi must be in live mode (Settings → Mode → Live).
2. With the key still on your clipboard, open **Settings → Model (Claude Haiku 5.5) → Import key from clipboard**.
   - Somi reads the clipboard in its main process, stores the key encrypted with your macOS Keychain, and **clears the clipboard**.
   - The settings page never sees the key. It shows only "Key: saved".
3. Optional: set the **daily token budget** (default 200,000 tokens per rolling 24 h) and **Ask before** (default: important actions only).
4. Settings → Connections should show **Language model (Claude Haiku 5.5)** as `live`.

## 3. Live test

1. **Ask a question** in chat, for example "What can you do for me today?" Somi should reply in its own voice, and no task is created.
2. **Run one read-only Sera task by chat,** for example "Can you have Sera check what's due on Gradescope this week?"
   - Expected: Somi replies that it's asking Sera (read only), and a Sera task appears **without an approval card**. The card's history says it ran under the approval policy.
   - Open the row: the instruction ends with "Read only: do not post, submit, send, buy, delete or change anything; if the task needs that, set needs_input and explain."
   - When Sera fills in the row, the chat message is phrased in Somi's voice and ends with "✓ Verified by Somi: SOMI-… · row N · completed_at …".
3. **Settings → Model** shows the calls and tokens used.

Optional check of the approval policy: "Ask Sera to reply 'thanks' on the Ed thread" should stop at the approval card. Cancel it.

## If something goes wrong

| You see | Meaning |
| --- | --- |
| "I need a Claude API key…" | No key saved; Somi fell back to fixed commands. Repeat step 2. |
| "Claude rejected my API key" | The key is wrong or revoked. Create a new one and import it again. |
| "Claude is rate-limiting me" / "overloaded" | A temporary limit. Somi doesn't retry on its own; ask again in a minute. |
| "I've used my model budget…" | The daily budget is reached. Raise it in Settings → Model, or wait. |

After the test, tell me what happened. I'll read the local task and usage records, which hold token counts but no prompt text and no key, and record the result in docs/INTEGRATIONS.md.

To remove the key: **Settings → Model → Remove key.** You can also revoke it in the Anthropic Console.
