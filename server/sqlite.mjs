/**
 * Local-first SQLite storage backend using Node's built-in `node:sqlite`.
 *
 * Financial data (accounts, balances, transactions, sync runs, manual state)
 * is stored inside the browser-encrypted AES-256-GCM envelope (`app_state.state_json`)
 * so zero plaintext financial columns exist on disk in the database.
 */
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { isEnvelope } from '../src/crypto.mjs'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_state (
  profile_key TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  is_encrypted INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`

export function sqliteFileFor(dataDir) {
  return path.join(dataDir, 'levels.sqlite')
}

export function openSqliteDb(dbPath) {
  mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA busy_timeout = 3000;')
  db.exec(SCHEMA_SQL)
  db.prepare(
    `INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '1')`,
  ).run()
  try {
    chmodSync(dbPath, 0o600)
  } catch {
    /* ignore if filesystem does not support chmod */
  }
  return db
}

export function loadSqliteState(dbPath, profileKey) {
  if (!existsSync(dbPath)) return null
  const db = openSqliteDb(dbPath)
  try {
    const row = db.prepare('SELECT state_json FROM app_state WHERE profile_key = ? LIMIT 1').get(profileKey)
    return row ? JSON.parse(row.state_json) : null
  } finally {
    db.close()
  }
}

export function saveSqliteState(dbPath, profileKey, state) {
  const db = openSqliteDb(dbPath)
  try {
    const encrypted = isEnvelope(state) ? 1 : 0
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO app_state (profile_key, state_json, is_encrypted, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(profile_key)
       DO UPDATE SET state_json = excluded.state_json, is_encrypted = excluded.is_encrypted, updated_at = excluded.updated_at`,
    ).run(profileKey, JSON.stringify(state), encrypted, now)
  } finally {
    db.close()
  }
}

export function deleteSqliteState(dbPath, profileKey) {
  if (!existsSync(dbPath)) return
  const db = openSqliteDb(dbPath)
  try {
    db.prepare('DELETE FROM app_state WHERE profile_key = ?').run(profileKey)
  } finally {
    db.close()
  }
}

export function listSqliteProfiles(dbPath) {
  if (!existsSync(dbPath)) return []
  const db = openSqliteDb(dbPath)
  try {
    return db.prepare('SELECT profile_key, is_encrypted, updated_at FROM app_state ORDER BY profile_key').all()
  } finally {
    db.close()
  }
}
