/** Shared helpers for the local bank sync adapters. No bank data is ever logged here. */
import { createHash } from 'crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import path from 'path'

export function sha256Hex(s) {
  return createHash('sha256').update(String(s), 'utf8').digest('hex')
}
export function todayISO(now = new Date()) {
  return now.toISOString().slice(0, 10)
}
export function daysAgoISO(days, now = new Date()) {
  const d = new Date(now)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}
export function atomicWriteJson(file, obj) {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
  chmodSync(file, 0o600)
}
export function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
