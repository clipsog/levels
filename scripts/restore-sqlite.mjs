#!/usr/bin/env node
/**
 * Restore an encrypted SQLite backup created by `npm run db:backup` (backup-sqlite.mjs).
 *
 * Safety:
 * - Never overwrites current data without a safety copy.
 * - Creates a timestamped copy of the current `data/levels.sqlite` before any changes.
 * - Validates the backup format and refuses unknown/incompatible formats.
 * - Restores every profile from the backup (encrypted vaults + linked plaintext data).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openSqliteDb, sqliteFileFor } from '../server/sqlite.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DATA_DIR = process.env.LEVELS_DATA_DIR || path.join(ROOT, 'data')
const DEFAULT_BACKUP_DIR = path.join(homedir(), 'levels-backups')

const SUPPORTED_FORMAT = 'levels-sqlite-backup'
const SUPPORTED_VERSION = 1

function validateBackup(backup) {
  if (!backup || typeof backup !== 'object') throw new Error('Invalid backup: not an object')
  if (backup.format !== SUPPORTED_FORMAT) throw new Error(`Unsupported backup format: ${backup.format} (expected ${SUPPORTED_FORMAT})`)
  if (backup.version !== SUPPORTED_VERSION) throw new Error(`Unsupported backup version: ${backup.version} (expected ${SUPPORTED_VERSION})`)
  if (!backup.profiles || typeof backup.profiles !== 'object') throw new Error('Invalid backup: missing or invalid profiles')
  return true
}

function createSafetyCopy(dbPath) {
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-') + 'Z'
  const safetyDir = path.join(path.dirname(dbPath), '..', 'levels-backups', 'pre-restore')
  mkdirSync(safetyDir, { recursive: true })
  const safetyFile = path.join(safetyDir, `levels.sqlite.pre-restore-${stamp}`)
  copyFileSync(dbPath, safetyFile)
  chmodSync(safetyFile, 0o600)
  return safetyFile
}

export function restoreEncryptedBackup({
  backupFile = '',
  dataDir = DEFAULT_DATA_DIR,
  force = false,
} = {}) {
  const dbPath = sqliteFileFor(dataDir)

  // 1. Read and validate backup
  let backup
  try {
    const content = readFileSync(backupFile, 'utf8')
    backup = JSON.parse(content)
  } catch (e) {
    throw new Error(`Failed to read backup file: ${e.message}`)
  }
  validateBackup(backup)

  // 2. Safety copy of current database (if it exists)
  let safetyFile = null
  if (existsSync(dbPath)) {
    safetyFile = createSafetyCopy(dbPath)
    console.log(`Safety copy created: ${safetyFile}`)
  }

  // 3. Open database and restore each profile
  const db = openSqliteDb(dbPath)
  try {
    const stmt = db.prepare(
      `INSERT INTO app_state (profile_key, state_json, is_encrypted, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(profile_key)
       DO UPDATE SET state_json = excluded.state_json, is_encrypted = excluded.is_encrypted, updated_at = excluded.updated_at`,
    )

    let restored = 0
    for (const [profileKey, profile] of Object.entries(backup.profiles)) {
      const { state, encrypted, updatedAt } = profile
      const isEncrypted = encrypted ? 1 : 0
      const ts = updatedAt ?? new Date().toISOString()
      stmt.run(profileKey, JSON.stringify(state), isEncrypted, ts)
      restored++
    }

    console.log(`Restored ${restored} profile(s) from ${backupFile}`)
    return {
      ok: true,
      restored,
      safetyFile,
      backupFile,
      profiles: Object.keys(backup.profiles),
    }
  } finally {
    db.close()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const fileIdx = args.indexOf('--file')
  const forceIdx = args.indexOf('--force')
  const backupFile = fileIdx !== -1 && args[fileIdx + 1] ? args[fileIdx + 1] : ''
  const force = forceIdx !== -1

  if (!backupFile) {
    console.error('Usage: node scripts/restore-sqlite.mjs --file <backup-file> [--force]')
    process.exit(1)
  }

  try {
    const res = restoreEncryptedBackup({ backupFile, force })
    console.log(JSON.stringify(res, null, 2))
  } catch (e) {
    console.error(`Restore failed: ${e.message}`)
    process.exit(1)
  }
}