/**
 * One-time migration: Postgres app_state -> local files in data/.
 * Default source: local Homebrew Postgres (localhost:5432, db levels, user levels).
 * Supabase / any other Postgres (optional, later):
 *   LEVELS_SOURCE_URL='postgresql://...' node scripts/migrate-to-local.mjs --force
 * Refuses to overwrite existing local files unless --force.
 * Prints counts before and after, verifies the written JSON is identical.
 * An encrypted (envelope) row is copied opaquely; its counts print as ENCRYPTED.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'
import { formatCounts } from './count-state.mjs'

const args = process.argv.slice(2)
const force = args.includes('--force')
const dryRun = args.includes('--dry-run')
const urlArg = args[args.indexOf('--url') + 1]
const sourceUrl = urlArg || process.env.LEVELS_SOURCE_URL?.trim() || ''
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.LEVELS_DATA_DIR || path.join(root, 'data')

function fileFor(profileKey) {
  return path.join(dataDir, `state-${String(profileKey).replace(/[^A-Za-z0-9_-]/g, '-')}.json`)
}
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12)

const pool = sourceUrl
  ? new pg.Pool({ connectionString: sourceUrl, ...(sourceUrl.includes('supabase.com') ? { ssl: { rejectUnauthorized: false } } : {}) })
  : new pg.Pool({
      host: process.env.PGHOST ?? 'localhost',
      port: Number(process.env.PGPORT ?? 5432),
      user: process.env.PGUSER ?? 'levels',
      password: process.env.PGPASSWORD ?? 'levels_dev_password',
      database: process.env.PGDATABASE ?? 'levels',
    })

const q = await pool.query('select profile_key, state, updated_at from app_state order by profile_key')
console.log(`source: ${sourceUrl ? 'LEVELS_SOURCE_URL / --url' : 'local Postgres localhost:5432 levels'} rows=${q.rows.length}`)
if (!q.rows.length) {
  console.error('No rows in app_state - nothing to migrate.')
  await pool.end()
  process.exit(1)
}
let ok = true
for (const row of q.rows) {
  const raw = JSON.stringify(row.state)
  console.log(`BEFORE ${formatCounts(row.profile_key, row.state)} chars=${raw.length} sha=${sha(raw)} updated_at=${row.updated_at?.toISOString?.() ?? row.updated_at}`)
  const file = fileFor(row.profile_key)
  if (!dryRun) {
    if (existsSync(file) && !force) {
      console.error(`  SKIP: ${file} already exists - re-run with --force to overwrite.`)
      ok = false
      continue
    }
    mkdirSync(dataDir, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, JSON.stringify(row.state, null, 2) + '\n', { mode: 0o600 })
    chmodSync(tmp, 0o600)
    renameSync(tmp, file)
    chmodSync(file, 0o600)
    const back = JSON.parse(readFileSync(file, 'utf8'))
    const backRaw = JSON.stringify(back)
    const match = backRaw === raw
    console.log(`AFTER  ${formatCounts(row.profile_key, back)} chars=${backRaw.length} sha=${sha(backRaw)} file=${path.relative(root, file)} match=${match ? 'YES' : 'NO - STOP'}`)
    if (!match) ok = false
  }
}
await pool.end()
if (!ok) {
  console.error('Migration did NOT complete cleanly - Postgres is untouched, check the lines above.')
  process.exit(1)
}
console.log(dryRun ? 'Dry run only - no files written.' : 'Migration complete. Postgres untouched.')
