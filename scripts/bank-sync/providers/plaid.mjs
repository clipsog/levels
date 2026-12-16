/**
 * Plaid provider for the local bank sync (scripts/bank-sync/providers/plaid.mjs).
 * API-driven — no browser scraping. Uses the Plaid API (link/token/create,
 * item/public_token/exchange, accounts/get, transactions/sync) with credentials
 * and the access token stored in the macOS Keychain (service 'levels-plaid').
 * Environment defaults to Sandbox (PLAID_ENV). Never logs balances, account
 * numbers or credentials. Counts only.
 *
 * The provider implements the standard bank-sync provider interface so it shows
 * up in GET /api/banks and can be run via `run.mjs --bank plaid`. The connect
 * flow (Plaid Link) is started from the app UI via server routes
 * (POST /api/plaid/link-token, POST /api/plaid/exchange-token); this provider's
 * ensureLogin only checks whether an access token is already stored.
 *
 * Item errors: ITEM_LOGIN_REQUIRED / ITEM_NOT_FOUND from the Plaid API mean the
 * access token needs re-auth — the caller surfaces a "connect again" state.
 */
import fs from 'node:fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { atomicWriteJson, readJsonFile, sha256Hex } from '../shared.mjs'
import { dedupeById, makeTransaction, toCents } from '../model.mjs'
import {
  getPlaidAccessToken,
  setPlaidAccessToken,
  deletePlaidAccessToken,
  getPlaidCredentials,
  deletePlaidCredentials,
  hasPlaidAccessToken,
  isPlaidConfigured,
} from '../keychain-plaid.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const RUN_DIR = path.join(ROOT, 'data', 'bank-sync')
const CURSOR_FILE = path.join(RUN_DIR, 'plaid-cursor.json')

export const BANK = 'plaid'
export const ID = 'plaid'
export const NAME = 'Plaid'
export const LOGIN_URL = 'https://plaid.com/'
const SOURCE = 'Plaid (read-only, via Plaid API, on this Mac)'

const ENV_BASE = {
  sandbox: 'https://sandbox.plaid.com',
  development: 'https://development.plaid.com',
  production: 'https://production.plaid.com',
}
function baseUrl() {
  const env = (process.env.PLAID_ENV ?? 'sandbox').toLowerCase()
  return ENV_BASE[env] ?? ENV_BASE.sandbox
}

function plaidAccountId(plaidId) {
  return `plaid:${sha256Hex(String(plaidId)).slice(0, 16)}`
}

/** Call a Plaid API endpoint. client_id/secret come from the Keychain. */
async function plaidApi(pathName, body, { fetchImpl = fetch } = {}) {
  const creds = await getPlaidCredentials()
  if (!creds) {
    const err = new Error('PLAID_NOT_CONFIGURED: Plaid client_id/secret not in macOS Keychain (service levels-plaid).')
    err.code = 'PLAID_NOT_CONFIGURED'
    throw err
  }
  const res = await fetchImpl(`${baseUrl()}${pathName}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: creds.clientId, secret: creds.secret, ...body }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(`Plaid API error ${res.status}: ${data.error_code ?? data.error_message ?? JSON.stringify(data)}`)
    err.status = res.status
    err.code = data.error_code
    err.messageFromPlaid = data.error_message
    throw err
  }
  return data
}

/** Normalize a Plaid account into the canonical account shape. */
function normalizePlaidAccount(acc, institutionName, index = 0, usedIds = new Set()) {
  const balances = acc.balances ?? {}
  const balance = typeof balances.current === 'number' ? balances.current : null
  if (!acc.name || balance === null) return null
  const name = String(acc.name).trim().replace(/\s+/g, ' ')
  let base = plaidAccountId(acc.account_id)
  let id = base
  let n = 2
  while (usedIds.has(id)) { id = `${base}-${n++}` }
  usedIds.add(id)
  const type = String(acc.type ?? 'depository')
  const subtype = String(acc.subtype ?? 'checking')
  const cls = /credit|loan/i.test(type) ? 'liability' : /investment/i.test(type) ? 'investment' : 'cash'
  return {
    id,
    institution: institutionName ?? 'Plaid',
    institutionId: 'plaid',
    name,
    class: cls,
    type,
    subtype,
    mask: String(acc.mask ?? '').replace(/\D/g, '').slice(-4),
    currency: String(balances.iso_currency_code ?? 'CAD').toUpperCase(),
    balance,
    available: typeof balances.available === 'number' ? balances.available : null,
    limitEstimate: typeof balances.limit === 'number' ? balances.limit : null,
    apr: null,
    nextPaymentDue: null,
    minimumPayment: null,
  }
}

/** Normalize a Plaid transaction into the canonical model. */
function normalizePlaidTransaction(tx, accountId) {
  const date = String(tx.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const amountCents = toCents(tx.amount)
  if (amountCents === null || !tx.name) return null
  // Plaid: positive amount = money out (debit), negative = money in (credit).
  // Canonical model: negative = money out. Negate.
  const signedCents = -amountCents
  const description = String(tx.name).trim().replace(/\s+/g, ' ')
  const cat = Array.isArray(tx.category) && tx.category.length ? tx.category : []
  const category = {
    primary: cat[0] || 'UNKNOWN',
    detailed: (cat.length > 1 && cat[1] ? String(cat[1]) : description).slice(0, 80),
    confidence: cat.length ? 'medium' : 'low',
  }
  return makeTransaction({
    source: BANK,
    accountId,
    date,
    amountCents: signedCents,
    currency: String(tx.iso_currency_code ?? 'CAD').toUpperCase(),
    rawDescription: description,
    merchant: tx.merchant_name ? String(tx.merchant_name).trim() : description,
    category,
    pending: !!tx.pending,
    sourceTxId: tx.transaction_id ?? null,
  })
}

/** Read the persisted sync cursor. */
function readCursor() {
  const c = readJsonFile(CURSOR_FILE)
  return c && typeof c === 'object' && typeof c.cursor === 'string' ? c.cursor : null
}

/** Persist the sync cursor. */
function writeCursor(cursor) {
  atomicWriteJson(CURSOR_FILE, { cursor, updatedAt: new Date().toISOString() })
}

/** Clear the cursor (forces full resync on next sync). */
function clearCursor() {
  try {
    fs.unlinkSync(CURSOR_FILE)
  } catch {
    /* no cursor yet */
  }
}

/** Sync all transactions via /transactions/sync (paginated), grouped by canonical account id. */
async function syncAllTransactions(accessToken, { fetchImpl = fetch } = {}) {
  let cursor = readCursor()
  const allTxs = []
  for (let page = 0; page < 25; page++) {
    const body = { access_token: accessToken }
    if (cursor) body.cursor = cursor
    const data = await plaidApi('/transactions/sync', body, { fetchImpl })
    for (const tx of data.added ?? []) {
      const accountId = plaidAccountId(tx.account_id)
      const normalized = normalizePlaidTransaction(tx, accountId)
      if (normalized) allTxs.push(normalized)
    }
    if (!data.has_more) break
    cursor = data.next_cursor
    writeCursor(cursor)
  }
  if (cursor) writeCursor(cursor)
  // Group by canonical account id.
  const byAccount = new Map()
  for (const t of allTxs) {
    const list = byAccount.get(t.accountId) ?? []
    list.push(t)
    byAccount.set(t.accountId, list)
  }
  return { accessToken, transactions: byAccount }
}

// Per-run cache: sync once, reuse for every account in the same run.
let syncCache = null

export async function isLoggedIn(_page) {
  return await hasPlaidAccessToken()
}

export async function ensureLogin(_page, { headed = false } = {}) {
  if (await isLoggedIn(null)) return true
  const msg = 'Plaid item not connected — connect via Levels (Connect a bank, Plaid Link) first.'
  if (!headed) {
    const err = new Error(`NEEDS_SIGNIN: ${msg}`)
    err.code = 'NEEDS_SIGNIN'
    throw err
  }
  throw new Error(`NEEDS_SIGNIN: ${msg} Plaid Link is opened from the app, not from this runner.`)
}

export async function listAccounts(_page, { fetchImpl = fetch } = {}) {
  const accessToken = await getPlaidAccessToken()
  const data = await plaidApi('/accounts/get', { access_token: accessToken }, { fetchImpl })
  const institutionName = data.institution?.name ?? 'Plaid'
  const accounts = []
  const txOnly = []
  const usedIds = new Set()
  for (let i = 0; i < (data.accounts ?? []).length; i++) {
    const acc = normalizePlaidAccount(data.accounts[i], institutionName, i, usedIds)
    if (acc) accounts.push(acc)
    else txOnly.push({ id: `plaid:unknown-${i}`, name: String(data.accounts[i]?.name ?? 'Account'), reason: 'balance-unreadable' })
  }
  syncCache = null // fresh run: sync transactions on first readTransactions call
  return { accounts, txOnly, skipped: 0 }
}

export async function readBalance(_page, account, { fetchImpl = fetch } = {}) {
  const accessToken = await getPlaidAccessToken()
  const data = await plaidApi('/accounts/get', { access_token: accessToken }, { fetchImpl })
  const acc = (data.accounts ?? []).find((a) => plaidAccountId(a.account_id) === account.id)
  if (!acc) return null
  const balances = acc.balances ?? {}
  return typeof balances.current === 'number' ? balances.current : null
}

export async function readTransactions(_page, account, { since } = {}, { fetchImpl = fetch } = {}) {
  const accessToken = await getPlaidAccessToken()
  if (!syncCache || syncCache.accessToken !== accessToken) {
    syncCache = await syncAllTransactions(accessToken, { fetchImpl })
  }
  const txs = syncCache.transactions.get(account.id) ?? []
  if (since) {
    return { transactions: txs.filter((t) => t.date >= since), skipped: 0 }
  }
  return { transactions: txs, skipped: 0 }
}

export function dedupeTransactions(txs) {
  return dedupeById(txs)
}

export function withLastKnownBalances(accounts, txOnly, storedAccounts = []) {
  const storedById = new Map((storedAccounts ?? []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]))
  const out = [...accounts]
  const carried = []
  const omitted = []
  const usedIds = new Set(accounts.map((a) => a.id))
  for (const t of txOnly ?? []) {
    const prev = storedById.get(t.id)
    const kind = prev && (prev.type || prev.class || prev.subtype) ? { type: prev.type, class: prev.class, subtype: prev.subtype } : { type: t.type, class: t.class, subtype: t.subtype }
    if (prev && typeof prev.balance === 'number') {
      const normalized = normalizePlaidAccount({ account_id: '', name: t.name, balances: { current: prev.balance } }, institutionNameFor(prev), out.length, usedIds)
      if (normalized) { normalized.id = t.id; out.push(normalized); carried.push(t.id); continue }
    }
    const normalized = normalizePlaidAccount({ account_id: '', name: t.name, balances: { current: 0 } }, institutionNameFor(prev), out.length, usedIds)
    if (normalized) { normalized.id = t.id; out.push(normalized) }
    omitted.push(t.id)
  }
  return { accounts: out, carried, omitted }
}

function institutionNameFor(stored) {
  return stored && stored.institution ? stored.institution : 'Plaid'
}

export function buildPayload({ accounts, transactions, windowFrom, windowTo, syncedAt = new Date().toISOString() }) {
  return {
    format: 'levels-linked-v1',
    source: SOURCE,
    scope: 'institution',
    syncedAt,
    windowFrom,
    windowTo,
    institutions: [{ id: 'plaid', institutionId: 'plaid', name: 'Plaid', status: 'ok', updatedAt: syncedAt }],
    accounts,
    holdings: [],
    investmentTransactions: [],
    transactions,
  }
}

/* ---------- connect-flow helpers (used by server routes) ---------- */

/** Create a Plaid Link token. Returns { link_token }. */
export async function createLinkToken({ fetchImpl = fetch } = {}) {
  const creds = await getPlaidCredentials()
  if (!creds) {
    const err = new Error('PLAID_NOT_CONFIGURED')
    err.code = 'PLAID_NOT_CONFIGURED'
    throw err
  }
  const data = await plaidApi('/link/token/create', {
    client_name: 'Levels',
    user: { client_user_id: 'levels-user' },
    products: ['transactions'],
    country_codes: ['US', 'CA'],
    language: 'en',
  }, { fetchImpl })
  return { link_token: data.link_token }
}

/** Exchange a public_token for an access_token and store it in the Keychain. */
export async function exchangePublicToken(publicToken, { fetchImpl = fetch } = {}) {
  const data = await plaidApi('/item/public_token/exchange', { public_token: publicToken }, { fetchImpl })
  const accessToken = data.access_token
  await setPlaidAccessToken(accessToken)
  syncCache = null
  clearCursor() // new item: start with a full sync
  return { access_token: accessToken, item_id: data.item_id }
}

/** Remove the Plaid item and clear the stored access token. */
export async function removeItem({ fetchImpl = fetch } = {}) {
  const accessToken = await getPlaidAccessToken()
  if (accessToken) {
    try {
      await plaidApi('/item/remove', { access_token: accessToken }, { fetchImpl })
    } catch {
      /* item may already be removed — still clear local state */
    }
  }
  await deletePlaidAccessToken()
  syncCache = null
  clearCursor()
}

/** Get the current sync status: configured, connected, cursor state. */
export async function status() {
  const configured = await isPlaidConfigured()
  const connected = await hasPlaidAccessToken()
  const cursor = readCursor()
  return { configured, connected, hasCursor: !!cursor }
}

/** Standard provider interface (default export) so Plaid registers with the provider registry. */
export const provider = {
  id: ID,
  name: NAME,
  loginUrl: LOGIN_URL,
  beta: true,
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

/** Test-only: reset the per-run sync cache so each test starts fresh. */
export function __resetSyncCache() {
  syncCache = null
}
