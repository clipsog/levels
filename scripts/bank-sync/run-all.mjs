#!/usr/bin/env node
/**
 * Sync every connected bank, one after another, headless (for the launchd schedule).
 * A bank whose session expired exits with NEEDS_SIGNIN and is skipped; the others still run.
 * Exit code: 0 if every bank synced, 2 if any needs a sign-in, 1 if any failed.
 *   node scripts/bank-sync/run-all.mjs [--dry-run]
 */
import { spawnSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { connectedBankIds } from './providers/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..', '..')
const extra = process.argv.includes('--dry-run') ? ['--dry-run'] : []
const ids = connectedBankIds(ROOT)
if (!ids.length) {
  console.log('No bank is connected yet — nothing to sync.')
  process.exit(0)
}
let worst = 0
for (const id of ids) {
  console.log(`--- ${id} ---`)
  const r = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), '--bank', id, ...extra], { cwd: ROOT, stdio: 'inherit' })
  const code = r.status ?? 1
  if (code === 1) worst = 1
  else if (code === 2 && worst === 0) worst = 2
}
process.exit(worst)
