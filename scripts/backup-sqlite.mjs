#!/usr/bin/env node
/**
 * Export a backup of every `app_state` row in `data/levels.sqlite`
 * (or legacy JSON files as a fallback) to ~/levels-backups/.
 *
 * The main vault profile(s) must be AES-GCM encrypted envelopes, otherwise the
 * backup is refused. Linked bank profiles (`<profile>:linked`) are stored
 * unencrypted on disk by design (headless bank sync), so they are included
 * as-is and flagged `plaintext: true` in the backup file.
 * The backup file is written with mode 0600.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEnvelope } from '../src/crypto.mjs'
import { DatabaseSync } from 'node:sqlite'
import { sqliteFileFor } from '../server/sqlite.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DATA_DIR = process.env.LEVELS_DATA_DIR || path.join(ROOT, 'data')
const DEFAULT_BACKUP_DIR = path.join(homedir(), 'levels-backups')

const isLinkedKey = (key) => key.endsWith(':linked')

function loadAllSqliteRows(dbPath) {
  if (!existsSync(dbPath)) return []
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db
      .prepare('SELECT profile_key, state_json, updated_at FROM app_state ORDER BY profile_key')
      .all()
      .map((r) => ({ profileKey: r.profile_key, state: JSON.parse(r.state_json), updatedAt: r.updated_at }))
  } finally {
    db.close()
  }
}

function loadLegacyJsonRows(dataDir) {
  if (!existsSync(dataDir)) return []
  const rows = []
  for (const file of readdirSync(dataDir).filter((f) => /^state-.+\.json$/.test(f)).sort()) {
    const stem = file.slice('state-'.length, -'.json'.length)
    const profileKey = stem.endsWith('-linked') ? `${stem.slice(0, -'-linked'.length)}:linked` : stem
    rows.push({ profileKey, state: JSON.parse(readFileSync(path.join(dataDir, file), 'utf8')), updatedAt: null })
  }
  return rows
}

export function createEncryptedBackup({
  dataDir = DEFAULT_DATA_DIR,
  outDir = DEFAULT_BACKUP_DIR,
  outFile = '',
} = {}) {
  const dbPath = sqliteFileFor(dataDir)
  let rows = loadAllSqliteRows(dbPath)
  let source = 'sqlite'
  if (rows.length === 0) {
    rows = loadLegacyJsonRows(dataDir)
    source = 'json'
  }
  if (rows.length === 0) {
    throw new Error(`No vault found in ${dbPath}.`)
  }

  const profiles = {}
  const plaintextProfiles = []
  let encryptedCount = 0
  for (const row of rows) {
    const encrypted = isEnvelope(row.state)
    if (!encrypted && !isLinkedKey(row.profileKey)) {
      throw new Error(
        `Vault "${row.profileKey}" is not encrypted with AES-GCM. Unlock Levels and encrypt it first before backing up.`,
      )
    }
    if (encrypted) encryptedCount += 1
    else plaintextProfiles.push(row.profileKey)
    profiles[row.profileKey] = {
      encrypted,
      plaintext: !encrypted,
      updatedAt: row.updatedAt,
      state: row.state,
    }
  }
  if (encryptedCount === 0) {
    throw new Error('No encrypted AES-GCM vault found. Unlock Levels and encrypt it first before backing up.')
  }

  const createdAt = new Date().toISOString()
  const stamp = createdAt.slice(0, 19).replace(/:/g, '-') + 'Z'
  const dest = outFile || path.join(outDir, `levels-encrypted-backup-${stamp}.json`)
  mkdirSync(path.dirname(dest), { recursive: true })
  const payload = {
    format: 'levels-sqlite-backup',
    version: 1,
    createdAt,
    source,
    containsPlaintextLinkedData: plaintextProfiles.length > 0,
    plaintextProfiles,
    profiles,
  }
  writeFileSync(dest, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 })
  chmodSync(dest, 0o600)
  return {
    file: dest,
    profiles: Object.keys(profiles),
    encrypted: true,
    containsPlaintextLinkedData: plaintextProfiles.length > 0,
    plaintextProfiles,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const outIdx = args.indexOf('--out')
  const outFile = outIdx !== -1 && args[outIdx + 1] ? args[outIdx + 1] : ''
  const res = createEncryptedBackup({ outFile })
  console.log(JSON.stringify(res, null, 2))
}
