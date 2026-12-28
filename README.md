# Sellora

Lead generation, Philippine local dialer, and CRM (Phase 1 MVP). Multi-tenant: Beulah is tenant #1. Money is in PHP, times are shown in Asia/Manila, and it works on phones as well as desktops.

Built from *Sellora — Developer Build Instructions* (Nov 3, 2026).

## Run it

Needs **Node.js 22.13 or newer**. The database is the built-in `node:sqlite`. The only npm package is [Motion](https://motion.dev), the browser animation library. The server sends it to the browser at `/vendor/motion.js`. Without it the app still works, with simpler CSS animations.

```bash
npm install         # installs Motion
npm run seed:demo   # Beulah tenant + catalog + demo users and fictional data
npm start           # http://localhost:3000
npm test            # end-to-end API tests
```

Demo sign-ins all use the password `Sellora-demo-2026`:

| Role    | Email                |
|---------|----------------------|
| Owner   | owner@beulah.local   |
| Manager | manager@beulah.local |
| Agent   | agent1@beulah.local, agent2@beulah.local |
| Admin   | admin@beulah.local   |
| Viewer  | viewer@beulah.local  |

For a real install, use `npm run seed`. It creates only the tenant, the catalog, and the Owner account. The Owner's temporary password is printed once, and the Owner must change it on first sign-in. You can also set `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD` and `SEED_OWNER_NAME` first. `--reset` deletes the database for that environment and starts over. `--demo` is refused on `live`.

Other scripts:

- `npm run dev` restarts the server whenever a file changes.
- `npm run backup` writes an encrypted backup now.
- `npm run restore -- <file> --test` checks a backup without touching anything.
- `npm run restore -- <file> --to <db>` restores a backup into a database file.

## Online demo

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/marissebeulah/Sellora)

The button puts a demo online on Render's free plan, using `render.yaml`. With `DEMO_MODE=1` every visitor gets a private, throwaway copy of the sample data, so nobody sees or changes what another visitor does (`server/demo.js`). A copy is cleared after two idle hours, or when the server restarts. Never turn it on for a real installation.

In the demo, no real calls or texts are placed, uploaded files are not kept, nothing is sent to outside services, and the dialer is open at any hour. Try it locally with `DEMO_MODE=1 npm run start:demo`. This resets the local `dev` database, so set `DATA_DIR` to an empty folder first.

## Environment variables

| Variable | Purpose |
|---|---|
| `SELLORA_ENV` | `dev` (default), `test` or `live`. Each environment has its own database `data/sellora-<env>.db` and uploads folder. |
| `PORT` | Default 3000 |
| `DATA_DIR`, `DB_FILE` | Where data lives (default `./data`) |
| `TRUST_PROXY=1` | Read the client IP from `X-Forwarded-For` (for rate limits) when behind a proxy |
| `REQUIRE_2FA` | `1`/`0`. On by default in `live`: Owner and Admin must use an authenticator app. |
| `SELLORA_JOBS=0` | Turn off background jobs (reminders, daily summary, outbox, backups) |
| `BACKUP_DIR`, `BACKUP_KEY` | Daily encrypted backup at 02:00 Manila (AES-256-GCM). The newest 35 are kept. **Keep the key somewhere safe: backups cannot be opened without it.** |
| `REBPHIL_API_URL`, `REBPHIL_API_KEY` | Rebphil directory. If unset, the lead finder shows a clearly labelled **sample** directory of fictional businesses. |
| `TASKIQ_WEBHOOK_URL` | Won-deal handoff to TaskIQ |
| `ACCOUNTING_WEBHOOK_URL` | Won-deal and sale handoff to accounting |
| `SMS_PROVIDER=semaphore`, `SEMAPHORE_API_KEY`, `SEMAPHORE_SENDER` | Automatic SMS (or `SMS_WEBHOOK_URL` for another gateway) |
| `WEBHOOK_SECRET` | Signs outgoing webhooks (`X-Sellora-Signature`, HMAC-SHA256) |

Integrations never block the user. Messages go into an outbox and are retried with backoff for up to 12 attempts. A target that isn't configured is marked **held** and can be retried later from Settings → Integrations.

## Calling with a USB phone

An Android phone plugged into the computer that runs Sellora can place calls for the dialer. You click **Dial** on the PC and the phone calls. **Hang up** works from the PC, and the talk time is read from the phone's call log when the call ends. The call audio stays on the phone, so use its speaker, wired earphones, or a headset paired to the phone.

1. Get Google's Android platform-tools (the `adb` tool) and unzip it so that `tools/platform-tools/adb.exe` exists in this folder: <https://dl.google.com/android/repository/platform-tools-latest-windows.zip>. An `adb` on your PATH, or `ADB_PATH`, works too. The `tools/` folder is not kept in git.
2. On the phone, turn on **Developer options**: Settings → About phone → tap **Build number** 7 times. Then turn on **USB debugging** in Developer options. On Xiaomi/Redmi/POCO phones, also turn on **USB debugging (Security settings)**, or the phone may block dialing and hang-up from the PC.
3. Plug the phone in, unlock it, and tap **Allow** on "Allow USB debugging?" (tick "Always allow from this computer").
4. In the dialer, tick **Call with my USB phone**. Sellora remembers the choice in this browser.

**Show my phone.** The dialer's **Show my phone** button opens the phone's screen in a window on the PC, and you can click and type on it there. It uses [scrcpy](https://github.com/Genymobile/scrcpy): unzip the Windows release into `tools/` (for example `tools/scrcpy-win64-v5.1/scrcpy.exe`), or set `SCRCPY_PATH`. `scripts/phone-screen.bat` opens the same window without Sellora. The window shows the screen only. Android does not let other apps capture call audio, so the call is still heard and spoken on the phone.

**Recordings.** Turn on automatic call recording in the phone's own Phone app. When a USB call that was answered ends, Sellora copies that call's recording from the phone and attaches it to the call, so it plays in the call log. It reads Xiaomi's folder (`MIUI/sound_recorder/call_rec`) by default. For other phones, set `USB_PHONE_REC_DIR` to the folder where the Phone app saves recordings. Recordings are kept under `data/uploads-<env>/<tenant>/recordings/`. **Philippine law (RA 4200, the Anti-Wiretapping Act) requires the consent of everyone on the call before recording it.** Tell the customer the call is recorded at the start of every call.

| Variable | Purpose |
|---|---|
| `USB_PHONE` | `1`/`0`. On by default except in `live`, because every agent signed in to this server would share the one phone. |
| `USB_PHONE_SERIAL` | Which phone to use when more than one is plugged in (the serial from `adb devices`) |
| `ADB_PATH`, `SCRCPY_PATH` | Full path to `adb` or `scrcpy` if they are somewhere else |
| `USB_PHONE_REC_DIR` | Folder on the phone where its Phone app saves call recordings (Xiaomi's folder is checked by default) |

## Layout

```
server/            Node HTTP server (no framework)
  schema.sql       all tables; every row carries tenant_id
  app.js           routing, auth, security headers, static files
  routes/          auth, leads, dialer, deals, sales, admin
  dialer.js        queue, locking, calling hours, disposition engine
  deals.js         pricing, VAT, discounts, stage gates, won handoff
  jobs.js          reminders, escalations, daily summary, outbox, backups
  forms.js         public web form /f/<tenant-slug>
public/            single-page app (vanilla JS, hash routes)
scripts/           backup / restore
test/              node:test end-to-end tests
```

## What Phase 1 includes

- **Getting leads in:**
  - Quick add, with the N key from anywhere.
  - Full lead form.
  - CSV import with a preview and duplicate and number checks.
  - The Rebphil lead finder.
  - The public web form (`/f/beulah?product=&source=&campaign=`, which can be embedded in an iframe).
  - Ad campaigns with cost per lead, cost per sale and ROAS.
  - Every lead carries its consent flag, date and source.
- **Phone numbers:** PH numbers are normalized to +63, landlines included. Duplicates are checked by number and email. The do-not-call list is enforced everywhere.
- **Calling:**
  - Call lists.
  - Click-to-call, preview and power dialing through the agent's own phone, using `tel:` / `sms:` links.
  - "Push to phone" from a desktop to a linked phone.
  - Scripts.
  - One-click dispositions that act automatically: create a deal, schedule a callback, retry later, flag a wrong or invalid number, add to DNC, and so on.
  - Calling hours are enforced. A lead is locked to one agent while it is being called. An outcome is required before the next call.
- **CRM:**
  - Leads, companies and contacts.
  - A pipeline board with drag-and-drop on desktop and a "Move to…" menu on mobile.
  - Stage gates: next step and due date are always required, a proposal file is required, won needs a MOA/PO and payment terms, and lost needs a reason.
  - Activities and My Day.
  - The product catalog with the Beulah product families.
- **Money:**
  - Deal lines with VAT (12%, set in Settings).
  - Only the Owner can change prices.
  - Discounts above a role's limit go to the Owner for approval.
  - Record a sale.
  - The won handoff to TaskIQ and accounting.
- **Owner tools:**
  - Dashboard.
  - Roles: Owner, Manager, Agent, Admin, Viewer, Partner.
  - Users: disable with reassignment, reset password, reset 2FA.
  - Audit log and login history.
  - Archive, restore and purge.
  - CSV exports, which are logged.
  - Settings for stages, dispositions, lists and SMS templates.
- **Security:**
  - scrypt passwords and HttpOnly SameSite=Strict session cookies.
  - Inactivity timeout and TOTP 2FA.
  - Sign-in lockout after 5 failures.
  - CSRF header check, CSP and security headers.
  - Each tenant can see only its own data, checked on every query.
- **Data Privacy Act:** consent records and a privacy notice link on the web form. The Owner can export or erase a person's data. Erasing anonymizes the person and keeps any DNC entry.

## Not done yet / needs a decision

- **Shared login core.** The brief says to reuse NEHBUILDEV's shared login, users, roles, tenants and audit core used by TaskIQ. That core wasn't available here, so Sellora has its own. Tables and permission names are kept simple so they can be mapped onto the shared core.
- **Rebphil API.** The request and response format still needs to be agreed. Until then the adapter (`server/rebphil.js`) uses sample data.
- **Prices.** The catalog is seeded with ₱0 prices for the Owner to fill in. The demo seed uses made-up prices.
- **QR codes** for the web form are not generated in the app. Paste the form URL into any QR tool for now.
- **Excel (.xlsx) import.** Save the file as CSV first.
- **Uploads** (proposals, MOA/PO files) are not in the encrypted database backup. Back up `data/uploads-<env>` separately.
- **PostgreSQL.** SQLite is used for now. The data layer (`server/db.js`) is small, so it can be ported.
- **Phase 2 and later**, as listed in the brief: VoIP calling and recording, the SMS gateway in production, proposal generation, and the further modules.
- **Browser testing.** The UI has not yet been clicked through end to end in a real browser. The API is covered by `npm test`.
