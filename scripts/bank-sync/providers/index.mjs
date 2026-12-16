/**
 * Bank provider registry and per-bank browser profiles.
 *
 * Every provider is an object with the standard interface:
 *   id, name, loginUrl,
 *   isLoggedIn(page)                       -> boolean (signed-in page content, never just the URL)
 *   listAccounts(page)                     -> { accounts, txOnly, skipped }
 *   readBalance(page, account)             -> number | null (never guessed)
 *   readTransactions(page, account, {since}) -> { transactions, skipped }
 * plus the runner hooks ensureLogin, withLastKnownBalances, dedupeTransactions and
 * buildPayload. Providers never type, store or log a password or a 2FA code.
 */
import { existsSync } from 'fs'
import path from 'path'
import koho from './koho.mjs'
import plaid from './plaid.mjs'
import directLogin from './direct-login.mjs'
import { BANK_PROVIDERS } from './banks.mjs'

/** KOHO is tuned (hand-made selectors). Plaid is API-driven. Direct login is a headless-browser skeleton. Every other bank is generic auto-connect, BETA, UNTESTED. */
const LIST = [koho, plaid, directLogin, ...BANK_PROVIDERS]

export const PROVIDERS = Object.fromEntries(LIST.map((p) => [p.id, p]))

export function listProviders() {
  return LIST
}

/** What the app shows in "Connect a bank" (no functions, no paths). */
export function providerSummaries() {
  return LIST.map((p) => ({ id: p.id, name: p.name, loginUrl: p.loginUrl, tuned: !!p.tuned, beta: !!p.beta, status: p.beta ? 'beta, untested' : 'supported' }))
}

export function getProvider(bankId) {
  const key = String(bankId ?? 'koho').trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(PROVIDERS, key) ? PROVIDERS[key] : null
}

export function parseBankArg(argv = process.argv.slice(2)) {
  const idx = argv.indexOf('--bank')
  if (idx !== -1 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1].trim().toLowerCase()
  }
  return 'koho'
}

/** Bank ids are plain slugs; anything else is refused before it reaches a path. */
export function safeBankId(bankId) {
  const id = String(bankId ?? '').trim().toLowerCase()
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id) ? id : null
}

/**
 * Each bank gets its own browser profile folder `data/bank-browser/<id>/`.
 * KOHO keeps its existing profile: if the legacy flat profile (`data/bank-browser/Default`
 * or `data/bank-browser/Local State`) exists and `data/bank-browser/koho` does not, KOHO
 * keeps using `data/bank-browser` so its saved session survives unchanged.
 */
export function resolveProfileDir(root, bankId, exists = existsSync) {
  const id = safeBankId(bankId) ?? 'koho'
  const baseDir = path.join(root, 'data', 'bank-browser')
  const scopedDir = path.join(baseDir, id)
  if (id === 'koho' && !exists(scopedDir)) {
    if (exists(path.join(baseDir, 'Default')) || exists(path.join(baseDir, 'Local State'))) {
      return baseDir
    }
  }
  return scopedDir
}

/**
 * Banks that have been connected on this Mac: a saved browser profile and, for
 * auto-connect banks, learned pages. Used by "Sync all" and the schedule.
 */
export function connectedBankIds(root, exists = existsSync) {
  return LIST.filter((p) => {
    if (!exists(resolveProfileDir(root, p.id, exists))) return false
    if (p.tuned) return true
    return exists(path.join(root, 'data', 'bank-sync', `${p.id}-selectors.json`))
  }).map((p) => p.id)
}
