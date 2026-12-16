# Levels — TASKS

Shared handoff file for any coding tool (OpenCode, Kilo, OpenHands, Antigravity, Gemini CLI).

## How to use this file

1. Read this file first, before changing any code.
2. Work on the top unchecked item under **Next steps**. One item at a time.
3. Make small commits with clear messages.
4. Never commit secrets, credentials, bank data, session files, databases or personal data. Check `.gitignore` before adding files.
5. Never push, force-push or merge without the owner's OK.
6. Run `npm run build` and `node --test test/*.test.mjs` before finishing.
7. At the end of the session, update **Done** and **Notes / blockers** so the next tool can continue.

## Current goal

Finish Month 1 of the roadmap (Step 1, local-first Levels): Levels stores every account in an encrypted local database, with a standard transaction format, duplicate detection and auto-categories, plus encrypted backup and restore.

Branch: `multi-bank`.

Active milestone: Bitcoin self-custody, Phase 1 (watch-only) — see **Self-custody principles and roadmap** below.

## Done

- [x] Local-first encrypted app, AES-GCM vault, ObsidianUI interface (`af3a289`)
- [x] Multi-bank sync: provider interface, generic auto-connect, canonical transaction model, tests (`eb35d51`)
- [x] Cleanup for public repo: personal data removed, relative paths, docs; history squashed (`1248fac`)
- [x] Local-first SQLite storage for the encrypted vault, JSON-to-SQLite migration, encrypted backup (`9885868`)
- [x] Koho re-sync tests: no duplicates, category overrides preserved (`8137fb5`)
- [x] Backup fix: `npm run db:backup` now backs up every `app_state` row, including linked bank data (`6325739`)
- [x] `multi-bank` pushed to GitHub
- [x] Documented canonical transaction format in `docs/transaction-format.md`
- [x] Added `npm run db:restore` with safety copy and tests (`scripts/restore-sqlite.mjs`)
- [x] Fixed Koho sync bug: txOnly accounts (e.g. Savings with no balance selector) now included in payload with balance 0
- [x] Added local auto-categorization rules module (`scripts/categorization-rules.mjs`) with tests
- [x] Updated README and docs/local-bank-sync.md for local-first storage, backup/restore, adding a bank
- [x] Added SECURITY.md with data policy, backup/restore details, known limitations
- [x] Verified .gitignore covers all local data; no secrets in tracked files
- [x] Added Keychain login for resync: macOS Keychain via `security` CLI, autofill username/password, 2FA prompt in UI
- [x] Hardened Keychain writes: `security -i` prompt mode with `-w` last, password fed only via stdin (never argv)
- [x] Finished resync flow: shared Keychain/2FA helper used by the Koho and generic providers; 2FA prompt watcher fixed
- [x] Added Koho fixture tests: duplicates, pending-to-posted transitions, category overrides surviving re-sync
- [x] Fixed Koho Savings balance: sum Vault + RoundUps cards (h2-titled, Interest earned ignored), carry-last-known if a card is missing/hidden (`766438b`)
- [x] Added /crypto to Koho discover/probe and a `koho:crypto` investment account with an empty balance selector (`31fad82`)

## Self-custody principles and roadmap

- **What Levels builds:** only the parts that are unique to us: the in → hold → out flow, the privacy layer, the link between bank/platform-held money and self-custody, and the UI. Everything security-critical (key derivation, descriptors, addresses, UTXO tracking, PSBTs, signing) comes from a battle-tested open-source library (BDK / `@bitcoindevkit/bdk-wallet-node`), never hand-written cryptography.
- **Privacy is a swappable per-stage layer:** the backend used at each stage (in, hold, out) can be changed without changing the UX. Private by default, provable when chosen, always legal.
- **Localhost only:** the Levels server stays bound to `127.0.0.1`; Bitcoin API routes are only available from Levels on this Mac (loopback + local page guard).
- **No default backend:** Levels never queries any Bitcoin backend until the owner saves one in settings. UI hint suggests mempool.space (`https://mempool.space/api`) with the privacy note that a public Esplora server sees queried addresses; a self-hosted node is better.
- **No secrets in the open:** never log descriptors, addresses, amounts, changesets or keys. Watch-only descriptors and wallet state live only in the encrypted vault. Tests use public BIP84/BIP86 vectors and a mocked local Esplora server; no network.
- **Phases:** Phase 1 watch-only (descriptor/xpub only; backend-selectable UTXO/balance fetch; BIP-329 labels; bank vs self-custody split). Phase 2 Levels builds PSBTs, hardware wallet signs. Phase 3 Levels holds keys for small amounts, tested on signet/testnet first. Electrum deferred (BDK WASM speaks Esplora over HTTP(S) only).

### Phase 1 checklist (watch-only)

- [x] Step 1: BDK Node module — accept public descriptor/xpub/zpub, reject private keys/seeds, derive next receive address, sync via Esplora, flag reused addresses; tests with public vectors + mocked Esplora
- [x] Step 2: Server Bitcoin settings + guarded `/api/bitcoin/*` routes; no default backend URL; listed in `/api/network` only once configured
- [ ] Step 3: Encrypted vault model v5 with `bitcoin` wallets/snapshots; v4 migration; tests
- [x] Step 4: BIP-329 label parse/import/export + UTXO coin label lookup; tests
- [x] Step 5: Bitcoin view (setup, backend settings, sync, receive address, UTXOs, labels) + bank vs self-custody dashboard split
- [x] Step 6/7: Full test suite + build pass; summary

## Phase 2 (self-custody send flow — approved plan)

Libraries: BDK only for transaction/fee/verify/broadcast; `bbqr@1.2.0` (exact) for animated PSBT QR; `@zxing/browser@0.2.1` (exact, lazy-loaded) for QR import. Test signing uses a throwaway test key only inside test files; tests never broadcast externally (mocked Esplora only).

- [x] Step 1: Network support (default new test wallet to signet), server-enforced `allowMainnetSend=false` setting, vault v6 with wallet broadcasts + v4/v5 migration
- [x] Step 2: Fee estimates from configured Esplora + manual fee; BDK PSBT build with recipient validation, coin control + labels, fresh change; no default backend
- [x] Step 3: BDK signed PSBT verification (matches unsigned PSBT, fully signed) + explicit-confirm broadcast + save txid/auto-label outputs; tests with throwaway test key and mocked Esplora
- [x] Step 4: Send UI (compose, review + privacy warnings, export file/base64/BBQr QR, import signed PSBT, confirm broadcast); exact-pinned QR deps
- [x] Step 5: Direct USB/HID plan for Jade and BitBox02 documented only; full tests + build + summary
  - USB/HID is deferred and documented only; Levels remains Esplora-only for sync and broadcast.
  - Any future Jade/BitBox02 support must keep private keys on the device: Levels exports unsigned PSBT via file/base64/BBQr QR and imports signed PSBT only; Levels never holds keys, seeds, or PIN material.
  - USB/HID transport would require a device-specific signer abstraction (WebUSB/HID or desktop bridge), device discovery, pairing, PSBT presentation/confirmation on the device, signed PSBT import, then the existing explicit-confirm broadcast path.
  - Mainnet sending stays disabled by default; device support is tested on signet/testnet first and never enabled for mainnet without owner approval.

## Next steps (Month 1)

- [ ] **Koho Crypto balance — parked (needs a working read, no more sign-ins run for now).** `koho:crypto` is configured with balance selector `div.w-full.flex-1:has-text("Crypto balance")` anchored to `Crypto balance`, and `/crypto` is in `DISCOVER_PATHS`. Findings:
  - A redacted probe once captured the page fully (69 elements, 40 money elements) and showed the total in the "Crypto balance" header card (per-asset rows under "My assets" are holdings, not the total). Later probe runs captured only the shell (17 elements, 0 money elements).
  - In sync, direct `page.goto('/crypto')` lands on a shell: `textLen≈717`, no headings, no `$`, no "Crypto balance" label — React never paints the page. The 90s settle poll and the body-text/DOM read fallbacks all miss.
  - In-app navigation was tried (`navFrom`/`navLink` → load `/transactions`, click `a[href="/crypto"]`) for balance and transactions (`gotoAccountPage`); a headed dry-run still landed on the same 717-char shell, so it did not fix it. Discover (headed, scrolls + dwell) did capture the page once in that flow.
  - Re-verified with an already-signed-in persisted browser session (no sign-in prompt): `/crypto` still painted only the 717-char shell, and the crypto activity read skipped 5 rows (`skippedTx: 5`) — so this is not an auth problem.
  - Until resolved, the account syncs tx-only and stays in the payload via `withLastKnownBalances` (balance 0 if never read); transactions are read from `/crypto` too, so consider checking that separately. Do not guess new selectors; next step is one manual look in the discover flow, not another sync sign-in.
  - Other accounts are verified reading: Koho Spending (via body-text fallback) and Koho Savings (Vault + RoundUps).
- [ ] Owner checks the app: unlock Levels and confirm accounts, balances, transactions and categories look right after the SQLite migration. Keep the old `data/state-*.json` files until confirmed.
- [ ] Open a PR from `multi-bank` into `main` and merge it (only with the owner's OK).
- [ ] After publishing: the old JSON files can be deleted only after the owner confirms the migration worked.

## Notes / blockers

- The main vault (`default`) is encrypted in the browser with AES-GCM. Linked bank data (`default:linked`) is stored **unencrypted** on disk by design, for headless bank sync. Backup files therefore contain plaintext linked data and are written with mode 0600. Encrypting linked data at rest is an open improvement.
- Backups live in `~/levels-backups/`. A pre-migration copy is in `~/levels-backups/pre-sqlite-2026-12-14_175930/`. Restore safety copies go to `~/levels-backups/pre-restore/`.
- Never touch or commit `data/` (real data, bank browser profile, app icons).
- `npm run db:restore` implemented with validation, safety copy, and full test coverage.
- Keychain login is opt-in per bank (Bank view → key icon). Saved passwords live only in the macOS Keychain (`levels-bank-<bankId>`), written via `security -i` with the password on stdin — never argv, repo files, SQLite, or logs. In-flight 2FA codes briefly sit in a `0600` file under `data/bank-sync/twofa/` until consumed/cleared; never commit `data/`.

## Plaid integration (multi-bank, end-to-end)

Setup steps for Carl (no key values in this file):
1. Create a Plaid account at https://plaid.com/ and request a Trial tier (Sandbox is free and used by default).
2. In the Plaid Dashboard, note your `client_id` and `secret` (Sandbox credentials).
3. Add them to the macOS Keychain (service `levels-plaid`), account names `client_id` and `secret`.
4. Restart Levels. Connect a bank → Plaid → Plaid Link opens, exchange the public token, sync.
5. Docs: `docs/plaid.md` (setup, production enablement, error reference).
6. Production LaunchAgent template: `scripts/launchd/com.levels.api.plist.example` (not loaded by default).

Features:
- CSP allows `https://cdn.plaid.com` (script, frame) + Plaid API origins for Vite dev (5176) and dist (8787). Test: `test/csp.test.mjs`.
- `/transactions/sync` with per-item sync cursor: added/modified/removed transactions handled; deduped in ledger.
- Canadian institutions: transactions requested where available; graceful fallback (balances shown, note when unavailable).
- Auto-resync: toggle in Connected banks (6h, off by default) + "Sync all" button. Persisted in app state.
- Clear UI errors: invalid keys, production not approved, rate limits, INSTITUTION_NOT_SUPPORTED, Link closed by user.

Tests use mocks/fixtures only (mocked `security` CLI and mocked `fetch`), never the real Plaid API or real Keychain. Environment defaults to Sandbox (`PLAID_ENV`).


## v2 note — do not build

- USB/HID support for Jade and BitBox02 is v2. Do not build it. Levels remains Esplora-only for sync and broadcast.
- Any future Jade/BitBox02 support must keep private keys on the device: Levels exports unsigned PSBT via file/base64/BBQr QR and imports signed PSBT only; Levels never holds keys, seeds, or PIN material.

## Direct bank-login sync (design)

A second provider behind the same provider interface and normalized format as Plaid, for banks that have no API and must be reached through a local headless browser session on Carl's Mac.

- **Session:** local headless browser (Playwright), one profile per bank under `data/bank-browser/<id>/`. No remote browser, no cloud.
- **Credentials:** username/password stored only in the macOS Keychain (service `levels-bank-direct-login`), read at runtime via the `security` CLI — never in the repo, `.env`, SQLite, or logs.
- **2FA:** always approved by Carl live. The provider pauses and surfaces a 2FA prompt in the Levels UI; it never attempts unattended login, never stores 2FA secrets, and never auto-enters codes.
- **Rate limiting:** syncs are rate-limited (minimum interval between syncs, configurable per bank). No aggressive polling.
- **Challenge/captcha stop:** on any new challenge, captcha, or unexpected page, the sync stops immediately, reports "challenge required — approve in app", and waits for Carl. Never auto-solves.
- **First bank:** TBD by Carl. No bank is hard-coded or pre-connected.
- **Interface:** implements the standard provider interface (`isLoggedIn`, `listAccounts`, `readBalance`, `readTransactions`, `ensureLogin`, `withLastKnownBalances`, `dedupeTransactions`, `buildPayload`) producing the canonical account/transaction format, so it feeds the same screens and storage as Plaid and KOHO without UI changes.
- **Skeleton only:** this milestone builds only the skeleton, which always reports "not configured" and never logs in, never contacts a bank site, never touches a real Keychain. Fixture-based parser tests use fake data only.
