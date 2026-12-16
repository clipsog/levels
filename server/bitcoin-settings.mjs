/**
 * Esplora backend setting for watch-only Bitcoin wallets.
 * Stored in a private local file (chmod 600, git-ignored), never in the vault or logs.
 * There is no default URL: nothing is queried until the owner saves one.
 * Sending on mainnet is disabled unless the owner explicitly enables it.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeEsploraUrl } from './bitcoin.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

export function esploraConfigFile() {
  return process.env.LEVELS_ESPLORA_CONFIG || path.join(ROOT, '.esplora.json')
}

export function readEsploraSettings() {
  try {
    const file = esploraConfigFile()
    if (!existsSync(file)) return null
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || typeof parsed.url !== 'string') return null
    const url = normalizeEsploraUrl(parsed.url)
    if (!url) return null
    return {
      url,
      allowMainnetSend: parsed.allowMainnetSend === true,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    }
  } catch {
    return null
  }
}

export function publicEsploraSettings() {
  const s = readEsploraSettings()
  return {
    configured: !!s,
    url: s?.url ?? null,
    allowMainnetSend: s?.allowMainnetSend === true,
    updatedAt: s?.updatedAt ?? null,
  }
}

export function writeEsploraSettings(input) {
  const obj = input && typeof input === 'object' && !Array.isArray(input) ? input : { url: input }
  const url = normalizeEsploraUrl(obj.url)
  if (!url) throw new Error('Enter a valid Esplora backend URL (http:// or https://).')
  if (obj.allowMainnetSend !== undefined && typeof obj.allowMainnetSend !== 'boolean') {
    throw new Error('Choose whether mainnet sending is allowed.')
  }
  const existing = readEsploraSettings()
  const allowMainnetSend =
    typeof obj.allowMainnetSend === 'boolean' ? obj.allowMainnetSend : existing?.allowMainnetSend === true
  const file = esploraConfigFile()
  mkdirSync(path.dirname(file), { recursive: true })
  const next = { url, allowMainnetSend, updatedAt: new Date().toISOString() }
  writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    /* ignore if filesystem does not support chmod */
  }
  return publicEsploraSettings()
}

export function clearEsploraSettings() {
  rmSync(esploraConfigFile(), { force: true })
  return publicEsploraSettings()
}
