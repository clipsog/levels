/**
 * Direct bank-login provider skeleton (scripts/bank-sync/providers/direct-login.mjs).
 *
 * Local headless browser session on Carl's Mac for banks with no API. Credentials
 * stored only in the macOS Keychain (service 'levels-bank-direct-login'). 2FA
 * always approved by Carl live; never unattended. Rate-limited syncs; clear stop
 * on any new challenge or captcha. First bank: TBD by Carl.
 *
 * This skeleton implements the shared provider interface but NEVER logs in and
 * NEVER contacts a bank site. It always reports "not configured". Live login
 * implementation is deferred to a later milestone.
 *
 * The provider produces the same normalized account/transaction format as Plaid
 * and KOHO so it feeds the same screens and storage without UI changes.
 */
import { dedupeById, makeTransaction } from '../model.mjs'

export const ID = 'direct-login'
export const NAME = 'Direct bank login'
export const LOGIN_URL = ''
export const BANK = 'direct-login'
export const BETA = true
export const SOURCE = 'Direct bank login (headless, not yet implemented)'

/** Always not configured — the skeleton never stores or reads credentials. */
export function isConfigured() {
  return false
}

/** Sync status: always not configured, never connected. */
export async function status() {
  return { configured: false, connected: false, hasCursor: false }
}

/** Never logged in — the skeleton never starts a browser session. */
export async function isLoggedIn() {
  return false
}

/** Always throws NOT_CONFIGURED — direct login sync is not yet built. */
export async function ensureLogin() {
  const err = new Error('Direct bank-login sync not implemented — not configured and never logs in.')
  err.code = 'NOT_CONFIGURED'
  throw err
}

/** No accounts — never contacts a bank site. */
export async function listAccounts() {
  return { accounts: [], txOnly: [], skipped: 0 }
}

/** No balance — never reads from a bank site. */
export async function readBalance() {
  return null
}

/** No transactions — never reads from a bank site. */
export async function readTransactions() {
  return { transactions: [], skipped: 0 }
}

/** Dedupe by stable id, keeping the first copy. */
export function dedupeTransactions(txs) {
  return dedupeById(txs ?? [])
}

/** Carry txOnly accounts forward; omit those with no previous balance. */
export function withLastKnownBalances(accounts, txOnly, storedAccounts = []) {
  const storedById = new Map(
    (storedAccounts ?? []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a])
  )
  const out = [...accounts]
  const carried = []
  const omitted = []
  const usedIds = new Set(accounts.map((a) => a.id))
  for (const t of txOnly ?? []) {
    const prev = storedById.get(t.id)
    if (prev && typeof prev.balance === 'number') {
      const normalized = {
        id: t.id,
        institution: prev.institution ?? 'Direct bank login',
        institutionId: 'direct-login',
        name: t.name,
        class: prev.class ?? 'cash',
        type: prev.type ?? 'depository',
        subtype: prev.subtype ?? 'checking',
        mask: prev.mask ?? '',
        currency: prev.currency ?? 'CAD',
        balance: prev.balance,
        available: null,
        limitEstimate: null,
        apr: null,
        nextPaymentDue: null,
        minimumPayment: null,
      }
      out.push(normalized)
      carried.push(t.id)
      continue
    }
    const normalized = {
      id: t.id,
      institution: 'Direct bank login',
      institutionId: 'direct-login',
      name: t.name,
      class: t.class ?? 'cash',
      type: t.type ?? 'depository',
      subtype: t.subtype ?? 'checking',
      mask: '',
      currency: 'CAD',
      balance: 0,
      available: null,
      limitEstimate: null,
      apr: null,
      nextPaymentDue: null,
      minimumPayment: null,
    }
    out.push(normalized)
    omitted.push(t.id)
  }
  return { accounts: out, carried, omitted }
}

/** Build a levels-linked-v1 payload for the direct-login source. */
export function buildPayload({ accounts, transactions, windowFrom, windowTo, syncedAt = new Date().toISOString() }) {
  return {
    format: 'levels-linked-v1',
    source: SOURCE,
    scope: 'institution',
    syncedAt,
    windowFrom,
    windowTo,
    institutions: [{ id: 'direct-login', institutionId: 'direct-login', name: 'Direct bank login', status: 'ok', updatedAt: syncedAt }],
    accounts,
    holdings: [],
    investmentTransactions: [],
    transactions,
  }
}

/** Standard provider interface (default export). */
export const provider = {
  id: ID,
  name: NAME,
  loginUrl: LOGIN_URL,
  beta: BETA,
  source: SOURCE,
  isLoggedIn,
  ensureLogin,
  listAccounts,
  readBalance,
  readTransactions,
  dedupeTransactions,
  withLastKnownBalances,
  buildPayload,
}

export default provider
