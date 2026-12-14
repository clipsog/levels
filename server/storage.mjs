/**
 * Levels storage: sqlite (local-first default), file (legacy JSON), or postgres (opt-in).
 * The rest of the server only uses loadState/saveState/deleteState and never
 * touches SQLite, Postgres, or the filesystem directly.
 *
 * In `sqlite` mode, if `data/levels.sqlite` has no row for a profile yet,
 * `loadState` falls back to reading the legacy `data/state-<profile>.json`
 * without deleting it, so existing vaults continue working seamlessly until
 * migrated via `npm run db:migrate:sqlite`.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { deleteSqliteState, loadSqliteState, saveSqliteState, sqliteFileFor } from './sqlite.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DATA_DIR = process.env.LEVELS_DATA_DIR || path.join(ROOT, 'data')

function resolveStorageMode(raw = process.env.LEVELS_STORAGE) {
  const v = String(raw ?? 'sqlite').trim().toLowerCase()
  if (v === 'postgres') return 'postgres'
  if (v === 'file') return 'file'
  return 'sqlite'
}

export const STORAGE_MODE = resolveStorageMode()
export function getStorageMode() {
  return STORAGE_MODE
}

function fileFor(profileKey) {
  const safe = String(profileKey).replace(/[^A-Za-z0-9_-]/g, '-')
  return path.join(DATA_DIR, `state-${safe}.json`)
}
export function stateFileFor(profileKey) {
  return fileFor(profileKey)
}

async function loadFile(profileKey) {
  const f = fileFor(profileKey)
  if (!existsSync(f)) return null
  return JSON.parse(readFileSync(f, 'utf8'))
}

async function saveFile(profileKey, state) {
  mkdirSync(DATA_DIR, { recursive: true })
  const f = fileFor(profileKey)
  const tmp = `${f}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, f)
  chmodSync(f, 0o600)
}

async function deleteFile(profileKey) {
  const f = fileFor(profileKey)
  if (existsSync(f)) unlinkSync(f)
}

let poolPromise = null
async function getPool() {
  if (!poolPromise) {
    poolPromise = (async () => {
      const { default: pg } = await import('pg')
      const databaseUrl = process.env.DATABASE_URL?.trim()
      if (databaseUrl) {
        return new pg.Pool({
          connectionString: databaseUrl,
          ...(databaseUrl.includes('supabase.com') ? { ssl: { rejectUnauthorized: false } } : {}),
        })
      }
      return new pg.Pool({
        host: process.env.PGHOST ?? 'localhost',
        port: Number(process.env.PGPORT ?? 5432),
        user: process.env.PGUSER ?? 'levels',
        password: process.env.PGPASSWORD ?? 'levels_dev_password',
        database: process.env.PGDATABASE ?? 'levels',
        ...(process.env.PGSSL === '1' ? { ssl: { rejectUnauthorized: false } } : {}),
      })
    })()
  }
  return poolPromise
}

async function loadPostgres(profileKey) {
  const pool = await getPool()
  const q = await pool.query('select state from app_state where profile_key = $1 limit 1', [profileKey])
  return q.rows[0]?.state ?? null
}

async function savePostgres(profileKey, state) {
  const pool = await getPool()
  await pool.query(
    `insert into app_state (profile_key, state)
     values ($1, $2::jsonb)
     on conflict (profile_key)
     do update set state = excluded.state, updated_at = now()`,
    [profileKey, JSON.stringify(state)],
  )
}

async function deletePostgres(profileKey) {
  const pool = await getPool()
  await pool.query('delete from app_state where profile_key = $1', [profileKey])
}

export async function loadState(profileKey) {
  if (STORAGE_MODE === 'postgres') return loadPostgres(profileKey)
  if (STORAGE_MODE === 'file') return loadFile(profileKey)
  const dbPath = sqliteFileFor(DATA_DIR)
  const fromDb = loadSqliteState(dbPath, profileKey)
  if (fromDb !== null) return fromDb
  return loadFile(profileKey)
}

export async function saveState(profileKey, state) {
  if (STORAGE_MODE === 'postgres') return savePostgres(profileKey, state)
  if (STORAGE_MODE === 'file') return saveFile(profileKey, state)
  return saveSqliteState(sqliteFileFor(DATA_DIR), profileKey, state)
}

export async function deleteState(profileKey) {
  if (STORAGE_MODE === 'postgres') return deletePostgres(profileKey)
  if (STORAGE_MODE === 'file') return deleteFile(profileKey)
  return deleteSqliteState(sqliteFileFor(DATA_DIR), profileKey)
}

export async function storageHealth() {
  if (STORAGE_MODE === 'file') return { ok: true, storage: 'file', file: fileFor('default') }
  if (STORAGE_MODE === 'sqlite') return { ok: true, storage: 'sqlite', file: sqliteFileFor(DATA_DIR) }
  try {
    const pool = await getPool()
    await pool.query('select 1')
    return { ok: true, storage: 'postgres', database: true }
  } catch (err) {
    return { ok: false, storage: 'postgres', database: false, error: String(err) }
  }
}

/** Shared Assets DB pool: Postgres mode only, null otherwise. */
let sharedPoolPromise = null
export async function getSharedPool() {
  const url = process.env.SHARED_FINANCE_DATABASE_URL?.trim()
  if (!url || STORAGE_MODE !== 'postgres') return null
  if (!sharedPoolPromise) {
    sharedPoolPromise = (async () => {
      const { default: pg } = await import('pg')
      return new pg.Pool({
        connectionString: url,
        ...(url.includes('supabase.com') ? { ssl: { rejectUnauthorized: false } } : {}),
      })
    })()
  }
  return sharedPoolPromise
}
