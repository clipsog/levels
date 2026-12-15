# Local bank sync

Levels pulls your bank balances and transactions straight from your bank's website, on your Mac, with a dedicated browser. No aggregator (no Plaid), no Grok, no cloud. Nothing leaves the Mac.

## Several banks (Connect a bank)

KOHO is no longer the only bank. Open **Connect a bank** in Levels, pick a bank, and sign in
on its real page in the window that opens (2FA included); Levels learns the pages and syncs.
Every other bank uses the auto-connect provider and is **beta, untested** — see
[adding-a-bank.md](adding-a-bank.md). Each bank has its own browser profile
(`data/bank-browser/<id>/`; KOHO keeps using the old `data/bank-browser/` profile if it has
one), its own status (`data/bank-sync/status-<id>.json`) and live progress
(`progress-<id>.json`). The **Sync** button and the launchd schedule
(`scripts/bank-sync/run-all.mjs`) sync every connected bank one after another; a sync of one
bank replaces only that bank's accounts. **Disconnect** deletes that bank's browser profile and
learned pages (and, if you tick the box, its accounts and transactions in Levels).

API (loopback only, `x-levels: 1`): `GET /api/banks`, `DELETE /api/banks/:id` with
`{"confirm": "<id>", "removeData": false}`, `POST /api/bank-sync/run` with
`{"bank": "<id>" | "all", "headed": true|false}`.

## How it works

1. You press **Sync** in Levels (or the 6-hour schedule runs).
2. The Levels server starts `scripts/bank-sync/run.mjs` for one bank (KOHO first, Desjardins next).
3. Playwright opens Chromium with a **dedicated profile** at `~/levels/data/bank-browser/` — never your main Chrome profile, so your everyday browsing stays untouched.
4. The script reads your accounts and recent transactions from the bank's website, builds a `levels-linked-v1` payload (the same format the old Grok sync used), and POSTs it to the local Levels server (`POST /api/bank-sync` on 127.0.0.1:8787). The server merges it into the `<profile>:linked` row: dedupe by transaction id, pending transactions replaced when they post, 183 days kept.
5. The UI needs no changes — balances and transactions show up exactly as before.

Only counts are ever printed or logged. No passwords, no balances, no account numbers in any log or file the sync writes (the linked data file itself is the exception, by design — it holds what the UI shows, same as the old Plaid sync did).

## What the KOHO discover showed (2026-12-06)

After login KOHO lands on `/transactions` (the Spending account). Nav: Spending `/transactions`, Savings `/savings`.

- **Activity rows** are buttons (`button.rounded-8.group`) with 3 lines of text: name / `8:07 PM • Nov 30 • Interest` / `$12.34` or `+$12.34`. The adapter parses the row text — there are no sub-element selectors.
- **Sign rule:** money OUT is shown as a plain `$12.34`, money IN as `+$12.34`. There is no minus sign on the page.
- **Dates have no year** (`Nov 30`). The adapter attaches the current year, minus one if that would be in the future.
- **KOHO's own category** is the third segment of the middle line (Retail, Bills and Services, Interest, Other, Entertainment) and is mapped to Plaid categories; transfers and payroll are detected by keyword first.
- **Accounts are pages, not rows:** Spending `/transactions`, Savings `/savings`. The full activity list is `/transactions/history` — the `/transactions` page only shows the latest activity.
- **Balances:** Spending's balance is the "Spendable balance" card; the amount is read from the card text, anchored to the label, so a hidden balance is skipped instead of mistaken for a transaction amount. The Savings balance is still unidentified — the `/savings` capture shows Interest earned / Vault / RoundUps amounts but no clear main-balance element — so Savings is skipped until the balance probe in the discover output pins it down. Each account page has its own balance selector in `koho-selectors.json`.
- **The history page renders rows lazily** (the auto capture found none on first paint) and has a month selector, so it may be month-scoped. The sync scrolls to load rows, and the dry-run prints the fetched date range (`dateFrom`/`dateTo`), which settles whether it covers the whole 90-day window.

## Hands-off sync (no prompts)

The scheduled sync is headless and does not read from the terminal: pressing Sync (or the 6-hour schedule) runs it in the background — no window opens. If the saved bank session expired, the provider first tries the optional macOS Keychain login (see below), including a Levels UI prompt if the bank shows a 2FA challenge. If that does not complete sign-in, the run fails fast with `NEEDS_SIGNIN`, and the app shows a **Sign in to KOHO** button next to Sync: one click opens a KOHO window where you can finish signing in manually, then the sync runs.

## Session lifetime (the hard limit)

KOHO's web session is short-lived: a fresh launch landed on the login page about 12 minutes after the last sign-in, with a clean shutdown in between. That is the big problem for hands-off sync — a session that dies in minutes cannot power a 6-hour schedule.

What is realistic:

1. **Check for "remember me" first.** KOHO's login is Auth0 (`login.koho.ca`). Run `node scripts/bank-sync/run.mjs --bank koho --session` — it reports the KOHO cookies (names and expiry only, never values) and, when signed out, the login page's form controls. A cookie with a dated expiry says how long the session actually lasts; a `session` expiry means it dies when the browser closes. The login-form dump shows whether there is a "remember me" / "keep me signed in" checkbox. If there is one and you enable it, the session may last days or weeks — that is the best fix, and it costs one checkbox.
2. **If there is no such option, the short session is by design** (banking security: short-lived tokens, 2FA on re-login). Then hands-off sync cannot rely on a persistent session, and the honest setup is: press Sync when you want fresh data; if the session expired, the app shows the Sign in button and you sign in once (password + SMS). Roughly one sign-in per sync session, not once per day.
3. **Keep-alive is a band-aid, not a fix.** A job that opens the page every 10 minutes might trigger a silent token refresh while the app is open — but only if the refresh token survives a browser restart, which the `--session` probe will show. If the cookies are session cookies, a keep-alive cannot help at all (there is nothing to refresh after the browser closes). It also burns CPU and battery. Do not build it until the probe shows a refresh cookie with a longer life.

## When the balance cannot be read

An account whose balance cannot be read is not dropped: its transactions still sync. The payload carries its last known balance forward (the server replaces stored accounts with the payload, so omitting the account would delete its card from the UI), and the run log records which balances were carried (`carriedBalances`) and which accounts were omitted for having no previous balance (`omittedAccounts`). A carried balance is the last observed value, not a guess — it refreshes on the next run where the balance is readable.

Two causes, two fixes:

- **Hidden balance.** If the balance is hidden in the KOHO web app, the adapter tries the "Show balance" toggle: it reveals the balance, reads it, then re-hides it, restoring the display state. Only the dedicated sync browser is touched. If the toggle's label changed, the probe capture will show it.
- **Missing selector.** A page with no balance selector yet (Savings) syncs transactions only until the selector is filled in from the balance probe.

When the balance cannot be read, the run logs why as booleans (`cardFound`, `labelFound`, `dollarFound`, `revealed`) — no balances are ever printed.

## Clean shutdown (why the session survives)

Every run closes the browser before it exits — on success, on every failure, and on Ctrl+C or the process being stopped (SIGINT/SIGTERM). A run killed mid-flight used to leave Chromium in a "didn't shut down correctly" state, which wiped the saved session and forced an SMS 2FA on the next run. Closing cleanly is what keeps the session alive across restarts. (SIGKILL — force-quit — cannot be caught, so a force-quit can still lose the session; then just sign in again once.)

## Discover (automatic)

No more "navigate and press Enter": `node scripts/bank-sync/run.mjs --bank koho --discover --auto` signs in (headed, so you can complete 2FA), visits `/transactions`, `/savings` and `/transactions/history` itself, scrolls each page so lazy rows load, and saves the structure to `data/bank-sync/discover-koho.json`. The capture lists money-bearing elements and, for every standalone amount, its parent and siblings (the balance probe) — that is what pins down a balance element. Plain `--discover` keeps the manual flow (press Enter per page) for pages the auto run cannot reach.

## Balance probe (automatic)

To dump just the balance probe: `node scripts/bank-sync/run.mjs --bank koho --probe --headed`. It runs the automatic discover and then prints, for every page, each standalone amount with its parent and siblings (amounts redacted, structure only). Read the parent text to identify the balance — e.g. a `Spendable balance` parent means that amount is the Spending balance — then fill in that page's `balance` and `balanceAfter` in `data/bank-sync/koho-selectors.json`. If a page shows no standalone amounts, its balance is hidden (unhide it and re-run the probe) or the page had not loaded.

## First login

1. Run the discover step: `node scripts/bank-sync/run.mjs --bank koho --discover --auto --headed`
2. A Chromium window opens at KOHO's web app. **Sign in by hand** (including 2FA), unless you have optionally saved a Keychain login for the bank, in which case Levels autofills it and asks for any 2FA code in its own UI. The script then visits `/transactions`, `/savings` and `/transactions/history` itself and saves the structure to `data/bank-sync/discover-koho.json` (page structure only — amounts and digit runs redacted; the money list and balance probe show which element holds each balance, without its value).
3. Fill in each page's `balance` (and `balanceAfter`) in `data/bank-sync/koho-selectors.json` from the balance probe on that page's capture.
4. Dry-run: `node scripts/bank-sync/run.mjs --bank koho --dry-run` — prints counts only, writes nothing. It is headless and uses the saved session.
5. Real run: `node scripts/bank-sync/run.mjs --bank koho` — backs up the current linked data to `~/levels-backups/linked-<timestamp>.json` first, then imports.
6. Turn it on for the Sync button: set `LEVELS_SYNC_MODE=local` and restart the server. The button then runs the local sync instead of the Grok webhook. Unset it (or set `webhook`) to go back.

## 2FA and expired sessions

- The saved browser session is reused, but KOHO's web session is short-lived (about 12 minutes observed) — expect to sign in again most times you sync, not once and done. See "Session lifetime" above for what is realistic and how to check for a "remember me" option.
- When the bank asks for 2FA or the session expired: the provider tries the optional Keychain login first. If a 2FA challenge appears, a prompt opens in Levels; enter the code there and the waiting browser receives it. If sign-in still does not complete, the run fails with `NEEDS_SIGNIN` (see `data/bank-sync/last-run.json`) and the app shows a **Sign in to KOHO** button next to Sync. Click it — a visible window opens, you complete the sign-in and 2FA yourself, and the script continues on its own. It waits up to 10 minutes. From the Terminal, the same thing is `node scripts/bank-sync/run.mjs --bank koho --dry-run --headed`.
- Headless runs (the Sync button and the 6-hour schedule) can use a saved Keychain login and the Levels 2FA prompt. Without saved credentials, an expired session fails fast with `NEEDS_SIGNIN` instead of waiting.

## Keychain login (frictionless resync)

To avoid typing your password every time the session expires, you can save your bank login credentials in the macOS Keychain:

1. In the **Bank** view, click the **key** icon next to a connected bank.
2. Enter your username/email and password, click **Save Credentials**.
3. On the next sync (headed or headless), Levels will autofill the username and password fields on the bank's login page.
4. If the bank challenges with 2FA, a small prompt appears in the Levels UI — enter the code from your authenticator app or SMS, click **Submit Code**, and the waiting browser receives it automatically.

The credentials are stored in the macOS Keychain under the service name `levels-bank-<bankId>` (e.g., `levels-bank-koho`). Writes use `security -i` with `-w` last: the password is fed on stdin (twice, for the prompt's retype) so it never appears in the process argument list. Credentials are **never** written to the repo, SQLite database, bank-sync JSON files, or logs. The Keychain dialog shows the stored username (password is never displayed).

To update or remove credentials, open the Keychain dialog again and click **Update Credentials** or **Remove from Keychain**.

### 2FA prompt during sync

When a sync runs (headed or headless) and the bank presents a detectable 2FA challenge:
1. The provider asks the local Levels server for a code (`POST /api/keychain/<bankId>/twofa`).
2. The UI shows a **Two-factor authentication** dialog for that bank while the sync is running.
3. Enter the code from your authenticator app or SMS and click **Submit Code**.
4. The server hands the code to the waiting provider, which types it into the challenge field and continues the sign-in.
5. The one-shot request is consumed/deleted after use (or cleared on timeout).

This works for both headed and headless syncs when the challenge is detected. If it is not detected — or the code is not submitted in time — the provider falls back to the manual headed sign-in flow. The in-flight 2FA code briefly exists in a `0600` file under `data/bank-sync/twofa/` while the browser waits; it is deleted as soon as it is consumed. Never commit `data/`.

## When a bank site changes

Bank websites change their layout without warning. When a sync starts failing or returns zero accounts/transactions:

1. Check `data/bank-sync/last-run.json` and `/tmp/levels-banksync.log` (or the Terminal output) for the error.
2. Re-run the discover step (`--discover --headed`) and compare the new structure with the old `discover-koho.json`.
3. Update the selectors in `data/bank-sync/koho-selectors.json` to match the new layout.
4. Dry-run, then run for real. Your data is safe: a failed run writes nothing, and a real run backs up the linked data first.

Do not guess selectors. If a page changed a lot, re-discover rather than patching blind.

## Scope

This sync is for **your own accounts only**, on your own Mac. It reads balances and transactions and never moves money, never changes anything at the bank, and never shares anything with anyone. Each bank gets its own adapter in `scripts/bank-sync/<bank>.mjs` — KOHO first, Desjardins next.

## Local-first storage, backup & restore

Levels stores all data locally in an encrypted SQLite database (`data/levels.sqlite`):

- **Encrypted vault** (`default` profile): AES-256-GCM, key derived from your passphrase via PBKDF2-SHA256 (600,000 iterations).
- **Linked bank data** (`default:linked`): stored unencrypted for headless bank sync; included in backups but flagged as plaintext.
- **Automatic migration**: `npm run db:migrate:sqlite` converts legacy JSON files (`data/state-*.json`) to SQLite.

### Backup

```bash
npm run db:backup
```

- Creates an encrypted backup of all profiles (vault + linked data) to `~/levels-backups/levels-encrypted-backup-<timestamp>.json`.
- Written with 0600 permissions.
- Refuses to run if the vault is not encrypted.
- Linked data is included as plaintext (flagged in the backup file).

### Restore

```bash
npm run db:restore --file ~/levels-backups/levels-encrypted-backup-<timestamp>.json
```

- Validates backup format and version.
- Creates a timestamped safety copy of the current database in `~/levels-backups/pre-restore/` before any changes.
- Restores all profiles (encrypted vaults + linked plaintext data).
- Never overwrites current data without a safety copy.

## Files

- `scripts/bank-sync/run.mjs` — the runner (CLI + the thing the server spawns).
- `scripts/bank-sync/providers/koho.mjs` — the KOHO adapter (normalize, dedupe, scrape, discover).
- `scripts/bank-sync/providers/generic.mjs` — auto-connect provider for other banks.
- `scripts/bank-sync/keychain-login.mjs` — shared Keychain autofill + 2FA challenge handling for providers.
- `scripts/keychain.mjs` — macOS Keychain access via the `security` CLI (`security -i`, password on stdin).
- `server/keychain.mjs` — loopback Keychain credential routes + 2FA request/submission routes.
- `scripts/bank-sync/shared.mjs` — hashing, dates, atomic JSON writes.
- `scripts/bank-sync/koho-selectors.example.json` — selector template (real selectors live in git-ignored `data/bank-sync/koho-selectors.json`).
- `server/local-sync.mjs` — POST /api/bank-sync/run + GET /api/bank-sync/run (loopback only).
- `server/sync-mode.mjs` — `LEVELS_SYNC_MODE` (`local` vs `webhook`, default `webhook`).
- `scripts/launchd/com.levels.banksync.plist.example` — optional 6-hour schedule (not installed).
- `scripts/backup-sqlite.mjs` — creates encrypted backup (`npm run db:backup`).
- `scripts/restore-sqlite.mjs` — restores from backup with safety copy (`npm run db:restore`).
- `scripts/categorization-rules.mjs` — local auto-categorization rules (merchant/description keywords).
