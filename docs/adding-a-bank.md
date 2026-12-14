# Adding a bank

Levels connects to a bank the same way for every bank: you pick it in **Connect a bank**, a
window opens on the bank's **own sign-in page**, you sign in there (password and 2FA code go
to the bank, never to Levels), and Levels then reads your accounts and recent transactions
and keeps them synced on this Mac. There is no file import.

There are two kinds of bank providers:

| Kind | Banks | Code | Status |
| --- | --- | --- | --- |
| **Tuned** | KOHO | `scripts/bank-sync/providers/koho.mjs` — hand-written selectors and parsing | supported |
| **Auto-connect** | RBC, TD, Desjardins, BMO, Scotiabank, CIBC, National Bank, Tangerine, Simplii, EQ Bank, Wealthsimple | `scripts/bank-sync/providers/generic.mjs` + one line in `banks.mjs` | **beta, untested** |

Auto-connect banks have **not been tried on their real sites** yet. Expect the first connect of
each bank to need a second try, a bit of help (opening the accounts page), or a tuned provider.

## How auto-connect learns a bank

`makeGenericProvider()` in `scripts/bank-sync/providers/generic.mjs`:

1. **Sign-in (headed).** The runner opens the bank's `loginUrl` in a Playwright Chromium window
   with its own profile (`data/bank-browser/<id>/`). You sign in by hand. Levels waits up to
   10 minutes for a signed-in page: on one of the bank's `hosts`, no visible password field,
   and a sign-out control. Nothing is typed, stored or logged by Levels.
2. **Minimize.** The window is minimized (not closed, so session-only cookies survive) and the
   rest runs in the same session.
3. **Accounts list.** `generic/snapshot.mjs` looks for groups of repeated sibling elements
   (table rows, list items, cards) that each contain a money amount, and builds a stable CSS
   selector for them (ids, `data-testid`, non-hashed classes). `generic/learn.mjs` picks the
   best group: names plus balances, promo cards excluded. If none is found, the window is
   restored and the progress line asks you to open the page that lists your accounts (it keeps
   looking for 5 minutes).
4. **Transactions.** Levels opens the first account through its own link — only if the link
   is safe: anything mentioning transfer, pay, e-transfer, deposit, close, apply or sign-out is
   refused — and learns the transaction rows: date (EN/FR, ISO, numeric with D/M vs M/D decided
   from the data, "today/yesterday/aujourd'hui/hier"), description, amount (`1 234,56 $`,
   `-$12.34`, `(12.34)`, `CR/DR`), debit/credit columns from table headers, and the sign rule.
   Cards whose layout differs get their own per-account spec.
5. **Save.** What was learned (selectors, column positions, sign and date rules, account
   names with at most the last 4 digits the bank already shows — never amounts or credentials)
   goes to `data/bank-sync/<id>-selectors.json` (chmod 600).
6. **Later syncs (headless).** The saved session and selectors are reused with no window.
   If the session expired, or the selectors stop matching, the run stops with `NEEDS_SIGNIN`
   and the bank shows **Sign in again**; the next headed sign-in re-learns the pages.

Transactions from every bank go through `scripts/bank-sync/model.mjs` (`makeTransaction`),
so they share one canonical shape and stable de-duplication ids
(`<bank>:<sha256(date|amount|description|account)>`).

Known gaps of auto-connect: no "next page"/"load more" button clicking (it scrolls only), two
identical transactions on the same day for the same amount collapse into one, and a
description containing "pending" can mark a row pending.

## Adding another auto-connect bank

1. Find the bank's real sign-in URL from a **public source** (the bank's own site). Don't guess.
2. Add an entry to `BANKS` in `scripts/bank-sync/providers/banks.mjs`:
   ```js
   { id: 'mybank', name: 'My Bank', loginUrl: 'https://…', hosts: ['mybank.com'], loginUrlSource: 'where you confirmed it' },
   ```
   `id` must match `/^[a-z0-9][a-z0-9_-]{0,31}$/`. `hosts` are the domains a signed-in page can
   be on (subdomains match).
3. Run `npm run test:bank-sync` (the registry tests check every provider's shape) and
   `npm run build`.
4. Connect it from the app, or by hand: `node scripts/bank-sync/run.mjs --bank mybank --headed`.

## Turning a bank into a tuned provider

Do this when auto-connect is unreliable for a bank (unusual layout, data only behind an API,
accounts spread over several pages).

1. Copy the shape of `providers/koho.mjs`. A provider is a default-exported object with:
   - `id`, `name`, `loginUrl`, `hosts`, `tuned: true`, `beta: false`
   - `isLoggedIn(page)`, `ensureLogin(page, { headed })` — throw an `Error` whose message
     starts with `NEEDS_SIGNIN:` when a person has to sign in
   - `listAccounts(page)` → `{ accounts, txOnly, skipped }` (accounts in the `LinkedAccount`
     shape with `institutionId: id`)
   - `readTransactions(page, account, { since })` → `{ transactions, skipped }`, each built
     with `makeTransaction()` from `model.mjs` (`source: id`)
   - `dedupeTransactions(list)`, `withLastKnownBalances(accounts, txOnly, stored)`,
     `buildPayload({ accounts, transactions, windowFrom, windowTo })` — the payload must keep
     `scope: 'institution'` so the server replaces only this bank's accounts
   - optional `discover`, `probe`, `session` for the `--discover`, `--probe`, `--session` flags
2. Use `scripts/bank-sync/run.mjs --bank <id> --discover --headed` style tooling (see KOHO's
   `discover`) to capture selectors into `data/bank-sync/<id>-selectors.json`.
3. Register it in `providers/index.mjs` (`LIST`) **instead of** its `banks.mjs` entry, so the id
   stays the same and existing linked data and the browser profile keep working.
4. Add offline tests with made-up fixture pages (see `test/fixtures/banks/` and
   `test/bank-sync-generic.test.mjs`). Never commit real bank pages or data.

## Rules every provider follows

- Never type, store or log passwords or 2FA codes. The saved browser profile holds only the
  bank's own cookies, like any browser.
- Read-only navigation: never click anything that could move money or change settings.
- During a sync the only network traffic is the bank's own site and `127.0.0.1`.
- Progress messages (`progress.mjs`) never contain balances, amounts or account numbers.
