#!/usr/bin/env node
/**
 * Migrate existing local JSON state files (`data/state-*.json`) into
 * `data/levels.sqlite` without deleting the original JSON files.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isEnvelope } from '../src/crypto.mjs'
import { saveSqliteState, sqliteFileFor } from '../server/sqlite.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DATA_DIR = process.env.LEVELS_DATA_DIR || path.join(ROOT, 'data')

function profileKeyFromFilename(name) {
  const m = name.match(/^state-(.+)\.json$/)
  if (!m) return null
  const stem = m[1]
  if (stem.endsWith('-linked')) {
    return `${stem.slice(0, -'-linked'.length)}:linked`
  }
  return stem
}

export function migrateJsonToSqlite(dataDir = DEFAULT_DATA_DIR) {
  const dbPath = sqliteFileFor(dataDir)
  if (!existsSync(dataDir)) {
    return { dbPath, migrated: 0, profiles: [] }
  }
  const files = readdirSync(dataDir).filter((f) => /^state-.+\.json$/.test(f)).sort()
  const profiles = []
  for (const file of files) {
    const profileKey = profileKeyFromFilename(file)
    if (!profileKey) continue
    const raw = JSON.parse(readFileSync(path.join(dataDir, file), 'utf8'))
    saveSqliteState(dbPath, profileKey, raw)
    profiles.push({ file, profileKey, encrypted: isEnvelope(raw) })
  }
  return { dbPath, migrated: profiles.length, profiles }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const res = migrateJsonToSqlite()
  console.log(JSON.stringify(res, null, 2))
}
