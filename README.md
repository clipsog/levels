# Levels

Personal finance + investing dashboard (rebuilt Oct 10, 2026).

- Tabs: Overview, Accounts, Cash flow, Budget, Debt, Credit, Investing (Holdings, Watchlist, Earnings log).
- Run locally: `npm run dev:full` (API on :8787, UI on http://127.0.0.1:5176).
- **Local-first storage**: encrypted AES-256-GCM vault in SQLite (`data/levels.sqlite`). Each profile is an encrypted envelope; linked bank data is stored unencrypted for headless sync. Automatic migration from legacy JSON files.
- Watchlist seed: `src/data/watchlist.json`.
- Previous app archived at `~/levels-archive-20261010/`.

## Local-first storage

Levels stores all data locally on your Mac:

- **Encrypted vault** (`default` profile): AES-256-GCM, key derived from your passphrase via PBKDF2-SHA256 (600,000 iterations). Never leaves your machine.
- **Linked bank data** (`default:linked`): stored unencrypted for headless bank sync; included in backups but flagged as plaintext.
- **SQLite database** (`data/levels.sqlite`): WAL mode, 0600 permissions. Replaces legacy JSON files (`data/state-*.json`).
- **Automatic migration**: `npm run db:migrate:sqlite` converts existing JSON files to SQLite.

## Backup & Restore

```bash
# Create encrypted backup of all profiles (vault + linked data)
npm run db:backup

# Restore from backup (creates safety copy first)
npm run db:restore --file ~/levels-backups/levels-encrypted-backup-<timestamp>.json
```

- Backups written to `~/levels-backups/` with 0600 permissions.
- `db:backup` refuses to run if the vault is not encrypted.
- `db:restore` validates backup format/version, creates a timestamped safety copy of the current database before any changes, then restores all profiles.
- Safety copies stored in `~/levels-backups/pre-restore/`.

## Deploy on [Render](https://render.com)

1. New **Web Service** → connect this repo.
2. **Build command:** `npm ci && npm run build` (or `npm install && npm run build`).
3. **Start command (important):** use **`exec node server/index.mjs`** or at least **`node server/index.mjs`**. Do **not** use plain **`npm start`** on Render: `npm` stays the parent process while Node listens in a child, which often triggers Render’s **“New primary port detected”** loop and a deploy that never finishes. Locally, `npm start` is still fine.
4. **Environment:** add **`DATABASE_URL`** (your Supabase connection string). Render sets **`PORT`** automatically; the server uses it.
5. Optional: use **`render.yaml`** in the repo root for a [Blueprint](https://render.com/docs/blueprint-spec).

Production serves the Vite build from the same process as the API, so the UI keeps calling **`/api/state`** on the same host (no extra `VITE_*` URL).

**Render health check:** use **`/health`** (always 200 if the process is up). **`/health/db`** checks Postgres/Supabase (503 if the DB is down — use that for monitoring, not as Render’s only health URL, or deploys can loop when `DATABASE_URL` is wrong).

### Keep Render awake (optional)

This repo includes a GitHub Action keepalive job:

- Workflow: `.github/workflows/render-keepalive.yml`
- Schedule: every 10 minutes
- Target: your service health URL (recommended: `/health`)

Set this repo secret in GitHub:

- `RENDER_KEEPALIVE_URL` = `https://YOUR-SERVICE.onrender.com/health`

Then the workflow will ping periodically and reduce cold starts from inactivity.

---

## Local PostgreSQL (dev)

The app persists to PostgreSQL through a local API (`server/index.mjs`), with `localStorage` as backup fallback.

If your machine already has PostgreSQL running locally, use:

- Host: `localhost`
- Port: `5432`
- Database: `levels`
- User: `levels`
- Password: `levels_dev_password`

If you prefer Docker Postgres instead, this repo also includes `docker-compose.yml`:

```bash
npm run db:up
```

Docker DB defaults:

- Host: `localhost`
- Port: `54329`
- Database: `levels`
- User: `levels`
- Password: `levels_dev_password`

### Run app + API together

```bash
npm install
npm run dev:full
```

- Levels UI: `http://localhost:5176/`
- Levels API: `http://localhost:8787/`

### Run Levels + Assets (scheduler) together

**Assets** (scheduler app) lives next to this repo:

- Folder: `../.gemini/antigravity/scratch/value-scheduler` (relative to the repo, or your local checkout)
- Dev URL: `http://localhost:5190/`

One command starts **API + Levels + Assets**:

```bash
npm install
npm install --prefix ../.gemini/antigravity/scratch/value-scheduler
npm run dev:all
```

Or run the helper script:

```bash
./scripts/run-dev-stack.sh
```

### Keep dev stack “always on” (optional, macOS)

Copy `scripts/launchd/com.levels.assets.plist.example` to `~/Library/LaunchAgents/`, adjust paths if needed, then:

```bash
launchctl load ~/Library/LaunchAgents/com.levels.assets.plist
```

Stop with `launchctl unload ...`. Logs go to `/tmp/levels-assets-dev.log`.

Or run separately:

```bash
npm run api
npm run dev
```

Vite proxies `/api/*` to `http://localhost:8787`.

### DB utility commands (Docker workflow)

- Open SQL shell: `npm run db:psql`
- Follow DB logs: `npm run db:logs`
- Stop DB: `npm run db:down`
- Full reset (drops Docker DB volume): `npm run db:reset`

## Schema location

The initialization SQL is in:

- `db/init/001_schema.sql`

It creates a base `app_state` JSONB table to store app snapshots and is Postgres-compatible for Supabase.

### Apply schema to Supabase (or any Postgres)

Set `DATABASE_URL` to your connection string, then:

```bash
npm run db:migrate
```

This runs every `db/init/*.sql` file in sorted order via `scripts/migrate.mjs`.

### Copy your **local** data into Supabase (or any hosted DB)

The UI stores a copy in the browser as **`localStorage`** key **`levels-finance-v2`**. The hosted app reads/writes the same shape in Postgres table **`app_state`** (`profile_key` = `default`). Nothing syncs **from** your laptop **to** Supabase until you upload it once.

**Easiest (dev):** with **`npm run dev:full`** running, open **`/export-state.html` on the same host as Levels** (e.g. if the app is `http://localhost:5176`, use `http://localhost:5176/export-state.html` — **`localhost` and `127.0.0.1` do not share localStorage**). Or use the **“Download backup JSON”** link on the app (it uses your current host). Click **Download** — you get valid JSON.

1. Put **`DATABASE_URL`** in a **`.env`** file in the repo root (see **`.env.example`**; `.env` is gitignored), **or** export it in the shell.
2. From the repo root:

```bash
npm run db:push-state
```

With no filename, the script looks for **`./local-state.json`**, **`./levels-state-export.json`**, or **`~/Downloads/levels-state-export.json`**.

Or pass an explicit path:

```bash
npm run db:push-state -- ./my-state.json
```

Optional: **`LEVELS_PROFILE_KEY=myprofile`** if you use a non-default profile on the server.

3. Reload the **production** site; it will **`GET /api/state`** and load that snapshot.

**Via HTTP instead of DB** (no `DATABASE_URL` on your laptop): create **`payload.json`** containing `{"state": ... }` (same object as in localStorage), then:

```bash
curl -sS -X PUT "https://YOUR-SERVICE.onrender.com/api/state" \
  -H "Content-Type: application/json" \
  -d @payload.json
```

## Move to Supabase later

When ready for production:

1. Create a Supabase project and run `npm run db:migrate` with `DATABASE_URL` set (or paste `db/init/001_schema.sql` in the Supabase SQL editor).
2. Point the API at Supabase using `DATABASE_URL`.
3. Add auth + row-level security policies before exposing writes publicly.

## Local bank sync

Levels pulls bank balances and transactions straight from your bank's website, on your Mac, with a dedicated browser. No aggregator (no Plaid), no Grok, no cloud. Nothing leaves the Mac.

- KOHO first, Desjardins next. One adapter per bank in `scripts/bank-sync/providers/<bank>.mjs`.
- Runner: `node scripts/bank-sync/run.mjs --bank koho [--headed] [--discover] [--dry-run]`.
- First time: `--discover --headed` (sign in by hand, capture page structure), fill in `data/bank-sync/koho-selectors.json` from the discover output, then `--dry-run`, then a real run.
- Turn it on for the Sync button: `LEVELS_SYNC_MODE=local`, restart the server. Unset it to go back to the Grok webhook.
- Full guide: `docs/local-bank-sync.md` — first login, 2FA, what to do when a bank site changes, and that it's for your own accounts only.

## Adding a bank

Two kinds of bank providers:

| Kind | Banks | Code | Status |
|------|-------|------|--------|
| **Tuned** | KOHO | `scripts/bank-sync/providers/koho.mjs` — hand-written selectors and parsing | Supported |
| **Auto-connect** | RBC, TD, Desjardins, BMO, Scotiabank, CIBC, National Bank, Tangerine, Simplii, EQ Bank, Wealthsimple | `scripts/bank-sync/providers/generic.mjs` + entry in `banks.mjs` | **Beta, untested** |

Auto-connect banks have not been tried on their real sites yet. Expect the first connect to need a second try or a tuned provider.

### To add an auto-connect bank:

1. Find the bank's real sign-in URL from a public source (the bank's own site).
2. Add an entry to `BANKS` in `scripts/bank-sync/providers/banks.mjs`:
   ```js
   { id: 'mybank', name: 'My Bank', loginUrl: 'https://…', hosts: ['mybank.com'], loginUrlSource: 'where you confirmed it' }
   ```
   `id` must match `/^[a-z0-9][a-z0-9_-]{0,31}$/`. `hosts` are domains a signed-in page can be on (subdomains match).
3. Run `npm run test:bank-sync` and `npm run build`.
4. Connect from the app, or by hand: `node scripts/bank-sync/run.mjs --bank mybank --headed`.

### To create a tuned provider (when auto-connect is unreliable):

1. Copy the shape of `providers/koho.mjs`. A provider exports an object with `id`, `name`, `loginUrl`, `hosts`, `tuned: true`, `beta: false`, and methods: `isLoggedIn`, `ensureLogin`, `listAccounts`, `readTransactions`, `dedupeTransactions`, `withLastKnownBalances`, `buildPayload`, plus optional `discover`, `probe`, `session`.
2. Use `node scripts/bank-sync/run.mjs --bank <id> --discover --headed` to capture selectors into `data/bank-sync/<id>-selectors.json`.
3. Register in `providers/index.mjs` (`LIST`) instead of `banks.mjs` entry.
4. Add offline tests with fixture pages (see `test/fixtures/banks/` and `test/bank-sync-generic.test.mjs`). Never commit real bank pages or data.

Rules every provider follows:
- Never type, store, or log passwords or 2FA codes.
- Read-only navigation: never click anything that could move money or change settings.
- During sync, only network traffic is the bank's site and `127.0.0.1`.
- Progress messages never contain balances, amounts, or account numbers.
