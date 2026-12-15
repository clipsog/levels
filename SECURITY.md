# Security Policy

## Data Stays Local

Levels is a **local-first** personal finance app. All your financial data stays on your Mac:

- **Encrypted vault** (`default` profile): AES-256-GCM encryption with keys derived from your passphrase via PBKDF2-SHA256 (600,000 iterations). The passphrase never leaves your browser; encryption/decryption happens client-side.
- **Linked bank data** (`default:linked`): stored **unencrypted** on disk by design, to enable headless bank sync without requiring your passphrase. This data is included in backups but flagged as plaintext.
- **No cloud sync**: Nothing leaves your machine unless you explicitly configure a hosted database (Supabase/Postgres) for the web UI. The local bank sync talks only to your bank's website and `127.0.0.1`.

## Backup & Restore

### Encrypted Backups (`npm run db:backup`)

- Creates a JSON backup of **all** profiles (encrypted vault + linked bank data) in `~/levels-backups/`.
- File permissions: `0600` (read/write for owner only).
- Format: `levels-sqlite-backup` v1.
- **Refuses to run** if the main vault is not encrypted.
- Linked bank data is included as plaintext (flagged `plaintext: true` in the backup).

### Restore (`npm run db:restore`)

- Validates backup format and version before restoring.
- **Creates a safety copy** of the current database in `~/levels-backups/pre-restore/` before any changes.
- Restores all profiles (encrypted vaults + linked plaintext data).
- Never overwrites current data without a safety copy.

## Bank Sync Security

- **No credentials stored by default**: Levels does not store bank passwords or 2FA codes in its own database or files, and never logs them.
- **Optional Keychain storage**: You may choose to save your bank login (username/password) in the macOS Keychain (service `levels-bank-<bankId>`). Writes use `security -i` with `-w` last and feed the password only via stdin, so it is not exposed in the process argument list. This is **never** written to the repo, SQLite database, bank-sync JSON files, or logs. The Keychain is managed by macOS.
- **2FA prompt in UI**: When a provider detects a 2FA challenge during sync, it requests a code from the local server; a prompt appears in the Levels UI, and the submitted code is handed to the waiting browser process. The in-flight code briefly exists in a `0600` file under `data/bank-sync/twofa/` and is deleted once consumed (or cleared on timeout). Codes are never logged. Detection is best-effort: if no challenge is detected, the manual headed sign-in flow is used instead.
- **Dedicated browser profile**: Each bank gets its own Playwright Chromium profile (`data/bank-browser/<id>/`) — session cookies are isolated from your main browser.
- **Read-only navigation**: The sync never clicks anything that could move money or change settings.
- **Network isolation**: During sync, the only network traffic is to the bank's website and `127.0.0.1` (local Levels server).
- **Progress privacy**: Progress messages never contain balances, amounts, or account numbers.

## Known Limitations

1. **Linked bank data is unencrypted at rest** — This is by design for headless sync. The `default:linked` SQLite row and its backups contain plaintext account balances and transactions. Encrypting linked data at rest is a planned improvement.

2. **Backup files contain plaintext linked data** — Written with `0600` permissions. Anyone with read access to `~/levels-backups/` can see your linked bank transactions.

3. **Browser profile cookies** — The dedicated Chromium profile stores session cookies for each bank. These are not encrypted separately (Chromium handles this).

4. **Keychain credentials** — If you choose to store bank login credentials in the macOS Keychain, they are protected by the macOS Keychain security model. The `security` CLI is used to add/find/delete generic passwords; writes use `security -i` prompt mode with the password fed only via stdin (never argv). Credentials are never written to Levels files or logs.

5. **In-flight 2FA codes** — A submitted 2FA code briefly exists in a `0600` file under `data/bank-sync/twofa/` while the waiting browser process polls for it. It is deleted once consumed or on timeout, and never logged — but anyone who can read that file during the wait can see the code. `data/` must never be committed (it is gitignored).

## Reporting Security Issues

If you discover a security vulnerability, please report it privately by opening an issue on GitHub with the "Security" label, or email the maintainer directly. Do not disclose vulnerabilities publicly until they have been addressed.

## Verifying No Secrets in Repo

Before publishing, the maintainer should verify:

```bash
# Check for any .env files or secrets in tracked files
git ls-files | xargs grep -E "(password|secret|api_key|private_key)" | grep -v ".gitignore\|README\|docs\|\.md\|test\|\.test\."

# Ensure .gitignore covers all local data
git status --ignored
```