#!/usr/bin/env node
/**
 * Export an encrypted AES-GCM backup from `data/levels.sqlite` (or legacy JSON fallback).
 * Refuses to write an unencrypted backup.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEnvelope } from '../src/crypto.mjs'
import { loadSqliteState, sqliteFileFor } from '../server/sqlite.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DATA_DIR = process.env.LEVELS_DATA_DIR || path.join(ROOT, 'data')
const DEFAULT_BACKUP_DIR = path.join(homedir(), 'levels-backups')

export function createEncryptedBackup({
  dataDir = DEFAULT_DATA_DIR,
  outDir = DEFAULT_BACKUP_DIR,
  outFile = '',
  profileKey = 'default',
} = {}) {
  const dbPath = sqliteFileFor(dataDir)
  let state = loadSqliteState(dbPath, profileKey)
  if (state === null) {
    const legacy = path.join(dataDir, `state-${profileKey}.json`)
    if (existsSync(legacy)) state = JSON.parse(readFileSync(legacy, 'utf8'))
  }
  if (!state) {
    throw new Error(`No vault found for profile "${profileKey}" in ${dbPath}.`)
  }
  if (!isEnvelope(state)) {
    throw new Error(`Vault "${profileKey}" is not encrypted with AES-GCM. Unlock Levels and encrypt it first before backing up.`)
  }
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-') + 'Z'
  const dest = outFile || path.join(outDir, `levels-encrypted-backup-${stamp}.json`)
  mkdirSync(path.dirname(dest), { recursive: true })
  writeFileSync(dest, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
  chmodSync(dest, 0o600)
  return { file: dest, profileKey, encrypted: true, version: state.v }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const outIdx = args.indexOf('--out')
  const outFile = outIdx !== -1 && args[outIdx + 1] ? args[outIdx + 1] : ''
  const res = createEncryptedBackup({ outFile })
  console.log(JSON.stringify(res, null, 2))
}
