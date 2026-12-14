/**
 * Print the same counts from the local files, using the same code as the migration.
 * An encrypted file prints ENCRYPTED (counts unavailable without the passphrase).
 * Usage: node scripts/verify-local-state.mjs
 */
import { existsSync, readFileSync, statSync } from 'fs'
import { createHash } from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import { formatCounts } from './count-state.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.LEVELS_DATA_DIR || path.join(root, 'data')
let ok = true
for (const [profile, file] of [
  ['default', 'state-default.json'],
  ['default:linked', 'state-default-linked.json'],
]) {
  const full = path.join(dataDir, file)
  if (!existsSync(full)) {
    console.log(`${profile}: MISSING ${path.relative(root, full)}`)
    ok = false
    continue
  }
  const raw = readFileSync(full, 'utf8')
  let state
  try {
    state = JSON.parse(raw)
  } catch (e) {
    console.log(`${profile}: INVALID JSON in ${file}: ${e.message}`)
    ok = false
    continue
  }
  const compact = JSON.stringify(state)
  console.log(
    `${formatCounts(profile, state)} chars=${compact.length} sha=${createHash('sha256').update(compact).digest('hex').slice(0, 12)} bytes=${statSync(full).size} mode=${(statSync(full).mode & 0o777).toString(8)}`,
  )
}
if (!ok) process.exit(1)
console.log('Local files OK. Before encryption, expected: default accounts=2 cashflow=10 debts=2; default:linked accounts=5 tx=163 holdings=0 institutions=2.')
