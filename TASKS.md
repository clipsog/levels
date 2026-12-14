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

## Next steps (Month 1)

- [ ] Owner checks the app: unlock Levels and confirm accounts, balances, transactions and categories look right after the SQLite migration. Keep the old `data/state-*.json` files until confirmed.
- [ ] Open a PR from `multi-bank` into `main` and merge it (only with the owner's OK).
- [ ] Month 1 wk 2: review the canonical transaction format (account, date, amount, currency, merchant, category, source, hash) and document it.
- [ ] Month 1 wk 3: Koho import via login sync (not CSV) with duplicate detection and editable auto-categories. Verify end to end on real data; improve anything missing.
- [ ] Month 1 wk 3: optional local auto-categorization of transactions, tested on the owner's own data.
- [ ] Month 1 wk 4: add a restore command for the encrypted backup (`npm run db:backup` writes all profiles; there is no restore yet). Restoring must never overwrite current data without a safety copy.
- [ ] Month 1 wk 4: update README and docs (local storage, migration, backup/restore, bank sync).
- [ ] Month 1 wk 4: prepare the repo for publishing (owner decides when).
- [ ] After publishing: the old JSON files can be deleted only after the owner confirms the migration worked.

## Notes / blockers

- The main vault (`default`) is encrypted in the browser with AES-GCM. Linked bank data (`default:linked`) is stored **unencrypted** on disk by design, for headless bank sync. Backup files therefore contain plaintext linked data and are written with mode 0600. Encrypting linked data at rest is an open improvement.
- Backups live in `~/levels-backups/`. A pre-migration copy is in `~/levels-backups/pre-sqlite-2026-12-14_175930/`.
- Never touch or commit `data/` (real data, bank browser profile, app icons).
