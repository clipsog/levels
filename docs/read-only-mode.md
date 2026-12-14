# Read-only mode

Levels currently shows **only synced bank data**: accounts, balances and transactions, plus the Sync button and the lock screen. Encryption, encrypted backup export and the local bank sync work exactly as before.

## What is hidden

- The manual views and their nav tabs: Overview, Accounts, Cash flow, Budget, Debt, Credit, Investing.
- Every manual-entry edit form (add/edit account, cashflow line, spend, debt, card charge, holding, pending item).
- The net-worth line in the sidebar (it is computed from manual data) and the "Delete linked data" button.

## What is kept

- The Bank view: linked accounts, linked cards & loans, linked investment accounts, and all transactions (newest first, with categories as plain text — no category selectors).
- The Sync button (local bank sync in `local` mode, Grok webhook otherwise) and its settings panel.
- The lock screen, auto-lock after 15 minutes, and the encrypted backup download.

## How it works

One flag: `READ_ONLY` in `src/read-only.ts`. `src/main.ts` reads it and renders only the Bank view when it is true; the other views are not rendered, so their edit forms never appear and their handlers never fire.

## Turning the manual views back on

Set `READ_ONLY = false` in `src/read-only.ts` and rebuild (`npm run build`). Nothing was deleted: the views, their handlers and all saved data in `data/state-default.json` are still there, and the app picks up exactly where it left off.
