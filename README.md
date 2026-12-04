# AI Assistant Forwarder: maintainer README

**Website and download: [forwarder.benkol.com](https://forwarder.benkol.com/)**

A Windows desktop app (Electron) that forwards selected WhatsApp chats to the user's personal AI assistant, and can send WhatsApp messages on the user's behalf with safeguards. End users read [docs/USER-GUIDE.md](docs/USER-GUIDE.md); this file is for building, releasing and updating.

<p align="center"><img src="docs/images/how-it-works.svg" width="560" alt="How it works: WhatsApp on your phone sends messages to the app on your computer, which keeps only the chats you turned on, adds your notes, and every 5 minutes emails new messages from your Gmail to your AI assistant. Optionally, the assistant can send a WhatsApp for you after you approve it."></p>

The user guide shows the same chart (this SVG). The homepage, [forwarder.benkol.com](https://forwarder.benkol.com/) (`site/index.html`), has a simpler horizontal version without Send as me. If the flow changes, update all three.

## Quick start

```powershell
npm install
npm test                 # 50 tests: fake WhatsApp socket, fake Gmail/Outlook servers
npm start                # run from source (real WhatsApp and email!)
$env:AAF_DEMO = "1"; npm start   # demo mode: simulated WhatsApp + email, nothing leaves the PC
npm run dist             # build release\AI-Assistant-Forwarder-Setup-<version>.exe
```

Requires Node 22+ (tested with Node 24). npm 12 blocks install scripts by default; none of the blocked ones are needed. Electron's own binary is fetched by `npx install-electron` if `node_modules/electron/dist` is missing.

## How it works

```
 Electron main process (src/main/index.ts: window, tray, notifications, updater)
   └─ Engine (src/main/engine.ts): queue, digests, adapters, send-as-me, health
        ├─ WhatsApp worker: utilityProcess (src/main/whatsapp/worker.ts → core.ts, Baileys 7)
        ├─ Assistant adapters (src/main/adapters/*): one file per assistant
        └─ Email transports (src/main/transports/*): Gmail API, Microsoft Graph, OAuth (PKCE + loopback)
 UI (src/renderer/*, React): talks to main only through the preload bridge (IPC); no local web server
```

**Data** lives in `%APPDATA%\AI Assistant Forwarder\`:

| File | Contents |
|---|---|
| `settings.json` | user settings (not secret) |
| `state.json` | chats, LID↔phone aliases, health, activity log |
| `queue.json` | messages waiting for the next digest (survives restarts) |
| `send-as-me.json` | every send-as-me request and its result |
| `secrets\whatsapp-login.bin`, `secrets\oauth.bin` | WhatsApp login and OAuth tokens, encrypted with Windows DPAPI (Electron `safeStorage`) |
| `media\` | downloaded media waiting to be forwarded; deleted after delivery |
| `logs\app.log` | capped at 5 × 5 MB, rotated; secrets scrubbed |

**Delivery per assistant** (from the research in this project's first session):

| Assistant | Digests go to | Send-as-me commands come from |
|---|---|---|
| Instinct | Email to the user's `@mail.instinct.com`; optional (warned) WhatsApp forwarding to +1 650 870 2892 | Instinct's WhatsApp chat on the user's account |
| Meta Muse | Email to `@muse.ai` (user must verify their sending address in Muse) | Email from the Muse address (needs inbox access) |
| xAI Grok Bot | Email to `@mail.grokbot.com` | Email from the bot's address |
| Google Gemini Spark | Email to Spark's address (format unconfirmed, so not validated beyond "is an email") | Email from the Spark address |
| Claude Duet, OpenAI Dots | "Coming soon": no confirmed inbound channel yet | |

Command emails only run if DKIM or DMARC passed for the sender's domain (`Authentication-Results`), because a From header can be forged.

### Prototype lessons and where they're handled

| # | Lesson | Where |
|---|---|---|
| 1 | Fetch WA Web version on every (re)connect, check `isLatest`, fall back | `WaCore.pickVersion` |
| 2 | LID ↔ phone alias map; store chats under the phone form | `whatsapp/aliases.ts`, `WaCore.onAlias`, `Engine.onAlias` |
| 3 | libsignal secrets in console | `log.ts` (`installConsoleScrubber`, `redact`), worker console overrides, quiet Baileys logger |
| 4 | QR expiry (408) isn't a disconnect | `WaCore.onConnectionUpdate` (unregistered branch) |
| 5 | Only "down" alerts mark an outage reported | `health.ts` |
| 6 | Sent-folder clutter | Graph: `saveToSentItems:false` + move large-mail copies to Deleted Items. Gmail: API sends still land in Sent, so with the optional `gmail.modify` scope the app trashes its own copies by id and offers a one-click cleanup |
| 7 | UI must not overwrite unsaved edits | push-based state + `useDraft` in `renderer/api.ts` |
| 8 | Offline `append` messages, dedupe, 24 h cut-off, persisted queue | `WaCore.onUpsert`, `queue.ts` |
| 9 | Never forward assistant chat, self chat, status, newsletters, broadcasts | `WaCore.onMessage`, `Engine.workerConfig` |
| 10 | DPAPI for secrets, no network-facing dashboard, untrusted input | `store.ts`, IPC-only UI with CSP, send-as-me defaults to off and recommends "ask me" |

## One-time setup: Google and Microsoft sign-in

The app ships with OAuth client ids baked in at build time. Set them as environment variables before `npm run dist` (or put them in an untracked `build-config.json`, shaped like `{"google":{"clientId":"…","clientSecret":"…"},"microsoft":{"clientId":"…"}}`).

### Google (Gmail)

1. [Google Cloud Console](https://console.cloud.google.com/): create a project, e.g. "AI Assistant Forwarder".
2. **APIs & Services → Library**: enable the **Gmail API**.
3. **OAuth consent screen**: User type **External**. App name "AI Assistant Forwarder". Add the scopes `gmail.send` and `gmail.modify`.
4. **Publishing status → Publish app** (switch to *In production*). **Don't stay in Testing**: refresh tokens for apps in Testing expire after 7 days, so users would have to sign in again every week. Unverified production apps show the "Google hasn't verified this app" screen (the user guide explains it) and are limited to **100 users**, which you've said is enough.
5. **Credentials → Create credentials → OAuth client ID → Desktop app**. Copy the client ID and secret. (For desktop apps the "secret" isn't really secret; Google requires it anyway.)

### Microsoft (Outlook.com, Hotmail, Microsoft 365)

> **Status (2 Dec 2026): not set up yet.** Personal Microsoft accounts can't register apps without an Azure directory (AADSTS16000 in the Entra admin centre), so this needs a free Azure account first. Until `AAF_MICROSOFT_CLIENT_ID` is set, the app shows "Sign in with Microsoft (coming soon)" and the guide tells Outlook users to use Gmail. Builds pick up the id automatically once it's in `build-config.json`, and auto-update delivers it to existing installs.

1. [Azure portal](https://portal.azure.com/) → **Microsoft Entra ID → App registrations → New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
3. Redirect URI: platform **Public client/native (mobile & desktop)**, value `http://localhost`. The app listens on `http://127.0.0.1:<random port>/callback`. *Not yet tested against a live tenant: if Microsoft rejects the redirect, add `http://127.0.0.1` as well.*
4. **Authentication**: set **Allow public client flows** to *Yes*.
5. **API permissions → Microsoft Graph → Delegated**: `Mail.Send`, `Mail.ReadWrite`, `User.Read`, `offline_access`, `openid`, `email`.
6. Copy the **Application (client) ID**. No secret is needed.

```powershell
$env:AAF_GOOGLE_CLIENT_ID = "…apps.googleusercontent.com"
$env:AAF_GOOGLE_CLIENT_SECRET = "…"
$env:AAF_MICROSOFT_CLIENT_ID = "…"
npm run dist
```

## Releasing and updating

Installers are published to **GitHub Releases** in a public repository. Installed apps check every 6 hours (and 30 seconds after start), download updates in the background, and install them on the next restart. The dashboard offers "Restart to update".

1. Releases go to the public repo **[benkol/ai-assistant-forwarder](https://github.com/benkol/ai-assistant-forwarder)** (`build.publish` in `package.json`). Each install remembers this address, so if you ever move the repo, existing installs stop getting updates until people reinstall. The repo must exist and be public before the first release.
2. Create a GitHub token with `contents: write` on that repo.
3. Bump `version` in `package.json` (e.g. `0.1.0` → `0.1.1`).
4. Publish:

   ```powershell
   $env:GH_TOKEN = "ghp_…"
   npm run release
   ```

   This uploads `AI-Assistant-Forwarder-Setup-<version>.exe`, its `.blockmap` and `latest.yml`. electron-updater reads `latest.yml`; don't delete it from a release.
5. Share the link `https://github.com/benkol/ai-assistant-forwarder/releases/latest` with friends and family, together with [the user guide](docs/USER-GUIDE.md).

The installer is **unsigned**, so the first run shows SmartScreen's "Windows protected your PC" (the guide covers it). Updates installed by the app don't show it again. If you ever buy a code-signing certificate, set `CSC_LINK`/`CSC_KEY_PASSWORD` and electron-builder signs automatically.

**Installer details:** one-click NSIS, per-user (`%LOCALAPPDATA%\Programs`), no admin rights, Start menu and desktop shortcuts, starts after install, starts at login with `--hidden` (users can turn it off). The uninstaller removes the login entry and asks whether to delete the user's data (`build/installer.nsh`; never asked during updates).

## Testing

- `npm test`: unit and end-to-end tests with a fake Baileys socket (`test/fakeWhatsApp.ts`) and fake Google/Microsoft endpoints (`test/fakeMail.ts`). Covers version fallback, 405 backoff, 408 QR expiry, 401 unlink, LID migration, offline `append` messages, exclusions, media naming, digests, Gmail/Graph sending (including chunked uploads and Sent cleanup), forged-sender rejection, OAuth PKCE, send-as-me rules, and the alert state machine.
- **Demo mode** (`AAF_DEMO=1`): a simulated WhatsApp (QR → auto "scan" after 6 s, sample groups, a new message every 15 s) and simulated Google/Microsoft servers. Uses a separate data folder (`…\AI Assistant Forwarder\demo`). "Sign in with Microsoft" works in demo mode only when the build has a Microsoft client id, or with `AAF_DEMO_MICROSOFT=1`.
- `node scripts/screenshots.mjs`: clicks through setup in demo mode and refreshes `docs/images/*.png`. Add `--packaged` to run it against `release/win-unpacked` instead.
- `npm run typecheck`.

Before the first real use, still to do with real accounts (nothing real has been linked or sent yet):
1. Link a real WhatsApp and check groups, contacts, media download and LID mapping.
2. Sign in with Microsoft once it's registered. (Google sign-in was tested live on 2 Dec 2026: refresh token, token refresh and the `gmail.send` permission all work.)
3. Send a real test digest to each assistant you can access, and check that send-as-me replies pass the DKIM/DMARC check for each assistant's domain.

## Adding a seventh assistant

1. Add the id to `AssistantId` in `src/shared/types.ts`.
2. Create `src/main/adapters/<id>.ts`. For an email assistant this is about 25 lines with `makeEmailAdapter` (see `grok.ts`). For an API/webhook assistant, implement `AssistantAdapter` directly: `deliver`, `notify`, `replySource`, `teachPrompt`, `validate`.
3. Add it to `ADAPTERS` in `src/main/adapters/index.ts`.
4. Put its icon in `src/renderer/images/assistants/` and add it to `LOGO_FILES` in `src/renderer/ui.tsx`. Without one, the app shows a coloured letter tile. The current icons are each product's own site icon (downloaded 3 Dec 2026). Duet, Dots, Grok Bot and Spark use their company's general icon. No company publishes a logo kit, and Google's brand rules restrict logo use to partners.

The UI picks it up automatically: card, connect form, teach prompt, and the Send-as-me tab if `canReply` is true.

## Project layout

```
src/shared/types.ts          types shared by main, worker and UI
src/main/index.ts            Electron shell: window, tray, IPC, updater, login item
src/main/engine.ts           orchestration
src/main/digest.ts           digest text, media file names, splitting large emails
src/main/queue.ts            persisted, de-duplicated queue
src/main/sendAsMe.ts         command parsing and safeguards
src/main/health.ts           tray colour and outage alerts
src/main/store.ts            atomic JSON + DPAPI secret store
src/main/log.ts              rotating logs, console scrubbing
src/main/demo.ts             demo mode
src/main/whatsapp/           worker entry, Baileys core, aliases, normalization, IPC protocol
src/main/transports/         OAuth, Gmail, Microsoft Graph, MIME helpers
src/main/adapters/           one file per assistant
src/renderer/                React UI (wizard + dashboard)
build/                       icons, NSIS include
scripts/                     build, icons, screenshots
test/                        vitest suites and fakes
docs/                        user guide and screenshots
```
