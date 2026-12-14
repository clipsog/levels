#!/usr/bin/env node
/**
 * Import a linked-bank sync file into Levels.
 *   node scripts/import-bank-sync.mjs [path]   (default: data/bank-sync.json)
 * Posts it to the local Levels server (POST /api/bank-sync on 127.0.0.1:8787).
 * Pass --keep to leave the file in place; by default it is deleted after a successful import.
 */
import { readFileSync, unlinkSync } from 'fs'

const args = process.argv.slice(2)
const keep = args.includes('--keep')
const file = args.find((a) => !a.startsWith('--')) ?? 'data/bank-sync.json'
const port = Number(process.env.LEVELS_API_PORT ?? 8787)

const body = readFileSync(file, 'utf8')
const res = await fetch(`http://127.0.0.1:${port}/api/bank-sync`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body,
})
const out = await res.json().catch(() => ({}))
if (!res.ok) {
  console.error('Import failed:', res.status, out.error ?? out)
  process.exit(1)
}
console.log(JSON.stringify(out))
if (!keep) unlinkSync(file)
