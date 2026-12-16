# Plaid integration — Levels

Levels connects to bank accounts through [Plaid](https://plaid.com/). Everything runs on
this Mac: the Plaid API credentials and per-item access tokens live only in the macOS
Keychain (service `levels-plaid`), never in the repo, `.env`, logs, or SQLite.

## Setup (Sandbox — default)

1. Create a Plaid account at https://plaid.com/ and request a Trial tier (Sandbox is free).
2. In the Plaid Dashboard, note your Sandbox `client_id` and `secret`.
3. Add them to the macOS Keychain (service `levels-plaid`), account names `client_id`
   and `secret`:
   ```
   security add-generic-password -s levels-plaid -a client_id -w
   security add-generic-password -s levels-plaid -a secret -w
   ```
   (Enter each value when prompted; it is fed via stdin, never on the command line.)
4. Restart Levels. In the app: **Connected banks → Connect bank with Plaid**.
5. Plaid Link opens, you select an institution and complete the link, Levels exchanges
   the public token for an access token stored per `item_id` in the Keychain, then
   syncs accounts + transactions.

## Sandbox vs Production

- **Sandbox** (`PLAID_ENV=sandbox`, the default): free, no approval needed, uses
  `user_good` / `pass_good` credentials and mock institutions. Safe for testing.
- **Production** (`PLAID_ENV=production`: requires Plaid approval for each institution
  you want to connect. Institutions not approved for Production will return an error.

## Enabling Production (Carl only)

Production is intentionally **not** auto-started. To enable:

1. Get Plaid Production credentials approved in the Plaid Dashboard.
2. Add Production `client_id`/`secret` to the Keychain (service `levels-plaid`).
   - Use separate Keychain accounts if you want to keep Sandbox and Production
     credentials side by side, and switch `PLAID_ENV` accordingly.
3. Install the LaunchAgent template:
   ```
   cp scripts/launchd/com.levels.api.plist.example ~/Library/LaunchAgents/com.levels.api.plist
   # Edit the paths in the plist to match your machine, then:
   launchctl load ~/Library/LaunchAgents/com.levels.api.plist
   ```
   The plist starts `server/index.mjs` with `PLAID_ENV=production`. It is **not**
   loaded by default — you must load it manually.
4. In Levels, connect banks via Plaid Link as usual. Production transactions flow
   into the same ledger as Sandbox data.

## What the Plaid flow does

1. **Link token** (`POST /api/plaid/link-token`): Levels asks Plaid for a Link token.
2. **Plaid Link** (browser, `https://cdn.plaid.com`): you select an institution and
   complete authentication. Levels never sees your bank credentials.
3. **Exchange** (`POST /api/plaid/exchange-token`): the `public_token` from Link is
   exchanged for an `access_token` + `item_id`, stored in the Keychain.
4. **Sync** (`POST /api/plaid/sync`): Levels calls Plaid `accounts/get` and
   `transactions/sync`, deduplicates transactions by ID, persists a sync cursor per
   item (so re-syncs pull only new data), and writes accounts/transactions to the
   linked bank ledger.
5. **Removed/modified transactions**: `/transactions/sync` reports removed and
   modified transaction IDs; Levels removes deleted transactions and replaces
   modified ones in the ledger.

## Auto-resync

- Toggle **Auto-resync every 6 hours** in Connected banks → Plaid connections.
- Off by default. When on, the server re-syncs all Plaid items every 6 hours while
  Levels is running.
- **Sync all** triggers an immediate sync of all connected Plaid items.

## Errors you may see

| Error | Meaning |
|-------|---------|
| Plaid not configured | `client_id`/`secret` missing from Keychain. Add them and restart. |
| Invalid keys | Keychain credentials are wrong. Re-add them. |
| Item needs re-auth | The bank session expired (`ITEM_LOGIN_REQUIRED`). Click Connect again. |
| Institution not supported | This institution isn't available in the current Plaid environment. |
| Rate limit exceeded | Plaid rate limit — wait and retry. |
| Not approved for Production | Institution isn't approved for Production access. Use Sandbox or request approval. |
| Link closed by user | You closed Plaid Link before finishing. No item was created; try again. |

## Data safety

- Credentials and access tokens: macOS Keychain only.
- Linked accounts/transactions: stored in the app state (`<profile>:linked`), which
  lives on disk unencrypted by design (needed for headless sync). Backups include it
  and are written with mode 0600.
- Nothing is sent to Plaid except via the Plaid API from this Mac, using the stored
  access token. Levels never logs balances, account numbers, or credentials.

## Direct bank login

Banks without a Plaid integration use a separate local browser-based provider
(see `docs/local-bank-sync.md`). Direct Desjardins sync is deferred.
