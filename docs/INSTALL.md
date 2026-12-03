# Installing Somi on your Mac (personal build)

Somi.app is built on your own Mac, for your own use. It is signed with a certificate from your login keychain and **not notarized**. Don't share the .app or .dmg: there is no public distribution (M7, DECISIONS D-061).

## Requirements
- An Apple silicon Mac with macOS 13 or later. The build is arm64 only.
- Node 24 or later, and this repository with `npm ci` run once.

## One-time signing setup
`npm run package` signs with a **stable** identity, so macOS keeps Somi's permissions (microphone, Messages) and its Keychain access across rebuilds. An ad-hoc signature would change with every build and reset them, so the script refuses to ad-hoc sign.

It picks the first identity that exists:
1. `SOMI_SIGN_IDENTITY`, if set (a SHA-1 hash or the exact name from `security find-identity -v -p codesigning`).
2. A certificate named **Somi Local Signing**.
3. An **Apple Development** certificate. Xcode creates one when you sign in under Xcode → Settings → Accounts.

If you have neither, create the self-signed certificate once:
1. Open **Keychain Access**. From the menu bar, choose Keychain Access → Certificate Assistant → **Create a Certificate…**
2. Name: `Somi Local Signing`. Identity Type: **Self-Signed Root**. Certificate Type: **Code Signing**. Click Create.
3. Check that `security find-identity -v -p codesigning` lists it. If it says "0 valid identities", open the certificate in Keychain Access → Trust, set **Code Signing** to Always Trust, and check again.

A signature names the certificate it was made with. An Apple Development certificate's name contains your Apple ID email, so anyone holding the app could read it. That is fine for a personal build. The self-signed certificate avoids it.

## Build
```sh
npm run package
```
- This builds without the character art (`SOMI_EXCLUDE_ART=1`, D-034) and packages `release/mac-arm64/Somi.app` and `release/Somi-<version>-arm64.dmg`.
- It then checks that:
  - no image from `somi_images/` or `images/` (or their processed copies) is inside the app
  - the signature verifies
  - Info.plist has the microphone and Apple Events usage strings
- The first time, macOS may ask whether `codesign` may use your signing key. Choose **Always Allow**.
- The first build also downloads electron-builder's DMG tool (`dmgbuild`) once. The Electron framework comes from `node_modules`, with no download.

## Install
1. Quit Somi if it's running (menu bar icon → Quit).
2. Drag `Somi.app` from the .dmg into Applications, or run `ditto release/mac-arm64/Somi.app /Applications/Somi.app`.
3. Open it from Applications.

**Gatekeeper, first open:**
- An app you built on this Mac isn't quarantined, so it opens normally.
- If macOS says Somi "can't be opened" or is from an unidentified developer (for example, after copying it from another Mac), Control-click Somi.app → **Open** → Open. Or go to System Settings → Privacy & Security → **Open Anyway**.
- Don't turn Gatekeeper off.

**Keychain, first time Somi stores a key:**
- macOS may ask whether Somi may use "Somi Safe Storage". Choose **Always Allow**.
- This Keychain entry holds the encryption key for Somi's stored keys and tokens. The development build uses the same entry name, which is why macOS asks the installed app once (D-061).

## Character art (optional, local only)
```sh
npm run install-art
```
- This copies the downscaled art into `~/Library/Application Support/Somi/character/`. Quit and reopen Somi to see it.
- Without it, Somi uses its plain portrait.
- The art never goes into the app, the repository or a .dmg.

## First run
- A **setup checklist** opens. It covers:
  - Claude key, ElevenLabs key, Google account, task sheet
  - Instinct doorbell
  - microphone and Messages permissions
- Each item shows live, demo or unconfigured, and can be skipped. Reopen the checklist any time from Settings → Setup and data.
- The installed app keeps its **own** data in `~/Library/Application Support/Somi`, separate from the development build's "Somi Dev". Enter each key once in the installed app; Somi never copies keys between the two. Chat history and settings from development don't carry over either.
- Somi starts in demo mode. Switch to live in Settings → Mode.

**Permissions macOS asks for, only when needed:**
- **Microphone:** the first time you hold push-to-talk.
- **Messages (Automation):** the first time Somi sends Sera's wake message, only with the iMessage doorbell.
- **Login Items:** turning on "Open Somi when I log in" may need approval in System Settings → General → Login Items.

## Updating
Run `npm run package` again, quit Somi, and replace `/Applications/Somi.app`. With the same signing identity, permissions and Keychain access stay. Your data folder is untouched.

## Uninstalling
1. In Somi: Settings → Setup and data → **Delete all Somi data…**
   - This removes chat, tasks, settings, the stored keys and Google tokens (it asks Google to revoke access), and voice usage, then restarts Somi.
   - It does not undo calendar events, sheet rows, emails or iMessages Somi already sent.
2. Quit Somi and delete `/Applications/Somi.app`. Then delete `~/Library/Application Support/Somi` (only the character art is left there).
3. Optional, once no Somi build is left on this Mac: in Keychain Access, delete "Somi Safe Storage". The development build uses it too.

## Not done (M7 scope)
- No notarization: add it only if you decide to distribute.
- No auto-update.
- No Intel or universal build.
- No custom app icon: Electron's default icon is used.
