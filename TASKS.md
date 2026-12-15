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

## Next steps (Month 1)

- [ ] Owner checks the app: unlock Levels and confirm accounts, balances, transactions and categories look right after the SQLite migration. Keep the old `data/state-*.json` files until confirmed.
- [ ] Open a PR from `multi-bank` into `main` and merge it (only with the owner's OK).
- [ ] After publishing: the old JSON files can be deleted only after the owner confirms the migration worked.

## Notes / blockers

- The main vault (`default`) is encrypted in the browser with AES-GCM. Linked bank data (`default:linked`) is stored **unencrypted** on disk by design, for headless bank sync. Backup files therefore contain plaintext linked data and are written with mode 0600. Encrypting linked data at rest is an open improvement.
- Backups live in `~/levels-backups/`. A pre-migration copy is in `~/levels-backups/pre-sqlite-2026-12-14_175930/`. Restore safety copies go to `~/levels-backups/pre-restore/`.
- Never touch or commit `data/` (real data, bank browser profile, app icons).
- `npm run db:restore` implemented with validation, safety copy, and full test coverage.
- Keychain login is opt-in per bank (Bank view → key icon). Saved passwords live only in the macOS Keychain (`levels-bank-<bankId>`), written via `security -i` with the password on stdin — never argv, repo files, SQLite, or logs. In-flight 2FA codes briefly sit in a `0600` file under `data/bank-sync/twofa/` until consumed/cleared; never commit `data/`.
