/**
 * Plaid provider for the local bank sync (scripts/bank-sync/providers/plaid.mjs).
 * API-driven — no browser scraping. Uses the Plaid API (link/token/create,
 * item/public_token/exchange, accounts/get, transactions/sync,
 * investments/holdings/get, investments/transactions/get) with credentials
 * and per-item access tokens stored in the macOS Keychain (service 'levels-plaid').
 * Environment defaults to Sandbox (PLAID_ENV). Never logs balances, account
 * numbers, positions or credentials. Counts only.
 *
 * Multi-item: one access token per Plaid item_id, stored under
 * 'access_token:<item_id>' with an index 'access_token:index'. Backward
 * compatible with the legacy single 'access_token' account.
 *
 * The provider implements the standard bank-sync provider interface so it shows
 * up in GET /api/banks and can be run via `run.mjs --bank plaid`. The connect
 * flow (Plaid Link) is started from the app UI via server routes
 * (POST /api/plaid/link-token, POST /api/plaid/exchange-token); this provider's
 * ensureLogin only checks whether an access token is already stored.
 *
 * Item errors: ITEM_LOGIN_REQUIRED / ITEM_NOT_FOUND from the Plaid API mean the
 * access token needs re-auth — the caller surfaces a "connect again" state.
 * PRODUCTS_NOT_SUPPORTED / ADDITIONAL_CONSENT_REQUIRED on investments endpoints
 * are surfaced per item so the rest of the link still completes.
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
  getPlaidItemIds,
  getPlaidItemsMeta,
  setPlaidItemMeta,
  tokenAccount,
} from '../keychain-plaid.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const RUN_DIR = path.join(ROOT, 'data', 'bank-sync')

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

function cursorFileFor(itemId) {
  return path.join(RUN_DIR, `plaid-cursor-${itemId}.json`)
}

const LEGACY_CURSOR_FILE = path.join(RUN_DIR, 'plaid-cursor.json')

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

/** Normalize a Plaid holding into the canonical holding shape (matches LinkedHolding in src/linked.ts). */
function normalizePlaidHolding(holding, securitiesById, accountId) {
  const securityId = holding.security_id
  const sec = securitiesById.get(securityId) ?? {}
  const quantity = Number(holding.quantity ?? 0)
  const price = typeof holding.institution_price === 'number' ? holding.institution_price : null
  const marketValue = typeof holding.institution_value === 'number' ? holding.institution_value : null
  const costBasis = typeof holding.cost_basis === 'number' ? holding.cost_basis : null
  const ticker = String(sec.ticker_symbol ?? '').trim() || null
  const name = String(sec.name ?? holding.name ?? '').trim() || 'Security'
  const type = String(sec.type ?? '').trim() || null
  return {
    id: `plaid:${sha256Hex([accountId, securityId].join('|')).slice(0, 16)}`,
    accountId,
    securityId,
    ticker,
    name,
    type,
    qty: quantity,
    cost: costBasis,
    price,
    value: marketValue,
    currency: String(holding.iso_currency_code ?? 'CAD').toUpperCase(),
  }
}

/** Normalize a Plaid investment transaction into the canonical model. */
function normalizePlaidInvestmentTransaction(tx, accountId) {
  const date = String(tx.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const amountCents = toCents(tx.amount)
  if (amountCents === null) return null
  // Plaid investment amounts: buys/fees are positive money out, sells/dividends
  // are positive money in depending on type. Canonical: negative = money out.
  let signedCents = -amountCents
  const t = String(tx.type ?? '').toLowerCase()
  if (/sell|dividend|interest|transfer_credit|credit/i.test(t)) signedCents = Math.abs(signedCents)
  if (/buy|fee|transfer_debit|debit|transfer/i.test(t) && !/sell|dividend|interest|credit/i.test(t)) signedCents = -Math.abs(signedCents)
  const description = String(tx.name ?? '').trim().replace(/\s+/g, ' ') || (tx.security_id ? `Investment ${tx.security_id}` : 'Investment transaction')
  if (!description) return null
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
    merchant: description,
    category,
    pending: false,
    sourceTxId: tx.investment_transaction_id ?? null,
  })
}

/** Read the persisted sync cursor for an item. */
function readCursor(itemId) {
  const file = itemId ? cursorFileFor(itemId) : LEGACY_CURSOR_FILE
  const c = readJsonFile(file)
  return c && typeof c === 'object' && typeof c.cursor === 'string' ? c.cursor : null
}

/** Persist the sync cursor for an item. */
function writeCursor(cursor, itemId) {
  const file = itemId ? cursorFileFor(itemId) : LEGACY_CURSOR_FILE
  atomicWriteJson(file, { cursor, updatedAt: new Date().toISOString() })
}

/** Clear the cursor for an item (forces full resync on next sync). */
function clearCursor(itemId) {
  try {
    const file = itemId ? cursorFileFor(itemId) : LEGACY_CURSOR_FILE
    fs.unlinkSync(file)
  } catch {
    /* no cursor yet */
  }
}

/** Sync all transactions via /transactions/sync (paginated) for one item.
 * Returns added (normalized), modified (normalized), and removed transaction ids,
 * plus the final cursor which is persisted per item. If the item does not
 * support transactions (e.g. investments-only Canadian institutions), the error
 * is captured in `transactionsError` instead of failing the whole sync. */
async function syncAllTransactions(accessToken, itemId, { fetchImpl = fetch } = {}) {
  let cursor = readCursor(itemId)
  const allAdded = []
  const allModified = []
  const allRemoved = []
  let transactionsError = null
  for (let page = 0; page < 25; page++) {
    const body = { access_token: accessToken }
    if (cursor) body.cursor = cursor
    let data
    try {
      data = await plaidApi('/transactions/sync', body, { fetchImpl })
    } catch (err) {
      // ITEM_LOGIN_REQUIRED / ITEM_NOT_FOUND still need re-auth — propagate.
      if (err.code === 'ITEM_LOGIN_REQUIRED' || err.code === 'ITEM_NOT_FOUND' || err.messageFromPlaid === 'ITEM_LOGIN_REQUIRED') throw err
      // Other errors (e.g. transactions not supported for this item) are captured
      // so the link can still complete with balances only.
      transactionsError = err
      break
    }
    for (const tx of data.added ?? []) {
      const accountId = plaidAccountId(tx.account_id)
      const normalized = normalizePlaidTransaction(tx, accountId)
      if (normalized) allAdded.push(normalized)
    }
    for (const tx of data.modified ?? []) {
      const accountId = plaidAccountId(tx.account_id)
      const normalized = normalizePlaidTransaction(tx, accountId)
      if (normalized) allModified.push(normalized)
    }
    for (const txId of data.removed ?? []) {
      allRemoved.push(txId)
    }
    if (!data.has_more) break
    cursor = data.next_cursor
    writeCursor(cursor, itemId)
  }
  if (cursor) writeCursor(cursor, itemId)
  // Group added/modified by canonical account id.
  const byAccount = new Map()
  for (const t of [...allAdded, ...allModified]) {
    const list = byAccount.get(t.accountId) ?? []
    list.push(t)
    byAccount.set(t.accountId, list)
  }
  return { accessToken, itemId, transactions: byAccount, added: allAdded, modified: allModified, removed: allRemoved, transactionsError }
}

/** Read holdings via /investments/holdings/get for one item. */
async function readHoldings(accessToken, itemId, { fetchImpl = fetch } = {}) {
  try {
    const data = await plaidApi('/investments/holdings/get', { access_token: accessToken }, { fetchImpl })
    const securitiesById = new Map()
    for (const sec of data.securities ?? []) {
      securitiesById.set(sec.security_id, sec)
    }
    const holdings = []
    for (const h of data.holdings ?? []) {
      holdings.push(normalizePlaidHolding(h, securitiesById, plaidAccountId(h.account_id)))
    }
    return { holdings, holdingsError: null }
  } catch (err) {
    // ITEM_LOGIN_REQUIRED still needs re-auth — propagate.
    if (err.code === 'ITEM_LOGIN_REQUIRED' || err.code === 'ITEM_NOT_FOUND' || err.messageFromPlaid === 'ITEM_LOGIN_REQUIRED') throw err
    // PRODUCTS_NOT_SUPPORTED / ADDITIONAL_CONSENT_REQUIRED -> item lacks investments consent.
    return { holdings: [], holdingsError: err }
  }
}

/** Read investment transactions via /investments/transactions/get for one item.
 * Last 24 months, paginated. */
async function readInvestmentTransactions(accessToken, itemId, { fetchImpl = fetch } = {}) {
  const to = new Date()
  const from = new Date(to)
  from.setMonth(from.getMonth() - 24)
  const iso = (d) => d.toISOString().slice(0, 10)
  const allTx = []
  let error = null
  let offset = 0
  const count = 500
  for (let page = 0; page < 25; page++) {
    let data
    try {
      data = await plaidApi('/investments/transactions/get', {
        access_token: accessToken,
        start_date: iso(from),
        end_date: iso(to),
        options: { count, offset },
      }, { fetchImpl })
    } catch (err) {
      if (err.code === 'ITEM_LOGIN_REQUIRED' || err.code === 'ITEM_NOT_FOUND' || err.messageFromPlaid === 'ITEM_LOGIN_REQUIRED') throw err
      error = err
      break
    }
    for (const tx of data.investment_transactions ?? []) {
      const normalized = normalizePlaidInvestmentTransaction(tx, plaidAccountId(tx.account_id))
      if (normalized) allTx.push(normalized)
    }
    offset += data.investment_transactions?.length ?? 0
    if (offset >= data.total_investment_transactions) break
  }
  return { transactions: allTx, investmentTransactionsError: error }
}

// Per-run cache: sync once per item, reuse for every account in the same run.
let syncCache = null
let holdingsCache = null
let investmentTxCache = null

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

/** Resolve the access token(s) to use: per-item tokens, or legacy single token. */
async function resolveAccessTokens() {
  const ids = await getPlaidItemIds()
  if (ids.length > 0) {
    const tokens = {}
    for (const id of ids) {
      const token = await getPlaidAccessToken(id)
      if (token) tokens[id] = token
    }
    return { mode: 'multi', tokens }
  }
  const legacy = await getPlaidAccessToken()
  return legacy ? { mode: 'legacy', tokens: { '__legacy__': legacy } } : { mode: 'none', tokens: {} }
}

export async function listAccounts(_page, { fetchImpl = fetch } = {}) {
  const resolved = await resolveAccessTokens()
  if (resolved.mode === 'none') return { accounts: [], txOnly: [], skipped: 0 }

  const accounts = []
  const txOnly = []
  const usedIds = new Set()

  for (const [itemId, accessToken] of Object.entries(resolved.tokens)) {
    try {
      const data = await plaidApi('/accounts/get', { access_token: accessToken }, { fetchImpl })
      const metaMap = getPlaidItemsMeta()
      let institutionName = data.institution?.name ?? data.item?.institution_name ?? metaMap[itemId]?.institutionName ?? null
      if (!institutionName) {
        try {
          const itemData = await plaidApi('/item/get', { access_token: accessToken }, { fetchImpl })
          institutionName = itemData.item?.institution_name ?? null
        } catch { /* ignore */ }
      }
      institutionName = institutionName ?? 'Plaid'
      const itemAccountSummaries = []
      for (let i = 0; i < (data.accounts ?? []).length; i++) {
        const acc = normalizePlaidAccount(data.accounts[i], institutionName, i, usedIds)
        if (acc) {
          accounts.push(acc)
          itemAccountSummaries.push({ name: acc.name, subtype: acc.subtype, type: acc.type })
        } else {
          txOnly.push({ id: `plaid:unknown-${i}`, name: String(data.accounts[i]?.name ?? 'Account'), reason: 'balance-unreadable' })
        }
      }
      setPlaidItemMeta(itemId, {
        institutionName,
        institutionId: data.item?.institution_id ?? metaMap[itemId]?.institutionId ?? null,
        accounts: itemAccountSummaries,
      })
    } catch {
      // Item may need re-auth; skip it and continue with others.
    }
  }

  syncCache = null // fresh run: sync transactions on first readTransactions call
  holdingsCache = null
  investmentTxCache = null
  return { accounts, txOnly, skipped: 0 }
}

export async function readBalance(_page, account, { fetchImpl = fetch } = {}) {
  const resolved = await resolveAccessTokens()
  if (resolved.mode === 'none') return null

  for (const [itemId, accessToken] of Object.entries(resolved.tokens)) {
    try {
      const data = await plaidApi('/accounts/get', { access_token: accessToken }, { fetchImpl })
      const acc = (data.accounts ?? []).find((a) => plaidAccountId(a.account_id) === account.id)
      if (acc) {
        const balances = acc.balances ?? {}
        return typeof balances.current === 'number' ? balances.current : null
      }
    } catch {
      // continue
    }
  }
  return null
}

export async function readTransactions(_page, account, { since } = {}, { fetchImpl = fetch } = {}) {
  const resolved = await resolveAccessTokens()
  if (resolved.mode === 'none') return { transactions: [], removed: [], modified: [], skipped: 0, transactionsError: null }

  let allAdded = []
  let allRemoved = []
  let allModified = []
  let transactionsError = null
  for (const [itemId, accessToken] of Object.entries(resolved.tokens)) {
    if (!syncCache || syncCache.accessToken !== accessToken || syncCache.itemId !== itemId) {
      syncCache = await syncAllTransactions(accessToken, itemId, { fetchImpl })
    }
    const txs = syncCache.transactions.get(account.id) ?? []
    allAdded = allAdded.concat(txs)
    allRemoved = allRemoved.concat(syncCache.removed ?? [])
    allModified = allModified.concat(syncCache.modified ?? [])
    if (syncCache.transactionsError) transactionsError = syncCache.transactionsError
  }

  const filtered = since ? allAdded.filter((t) => t.date >= since) : allAdded
  return { transactions: filtered, removed: allRemoved, modified: allModified, skipped: 0, transactionsError }
}

/** Read holdings for all items, grouped by canonical account id. */
export async function readHoldingsForAll({ fetchImpl = fetch } = {}) {
  const resolved = await resolveAccessTokens()
  if (resolved.mode === 'none') return { holdings: [], itemsWithError: [] }

  const holdings = []
  const itemsWithError = []
  for (const [itemId, accessToken] of Object.entries(resolved.tokens)) {
    if (!holdingsCache || holdingsCache.accessToken !== accessToken || holdingsCache.itemId !== itemId) {
      holdingsCache = await readHoldings(accessToken, itemId, { fetchImpl })
    }
    holdings.push(...holdingsCache.holdings)
    if (holdingsCache.holdingsError) itemsWithError.push({ itemId, error: holdingsCache.holdingsError })
  }
  return { holdings, itemsWithError }
}

/** Read investment transactions for all items. */
export async function readInvestmentTransactionsForAll({ fetchImpl = fetch } = {}) {
  const resolved = await resolveAccessTokens()
  if (resolved.mode === 'none') return { transactions: [], itemsWithError: [] }

  const transactions = []
  const itemsWithError = []
  for (const [itemId, accessToken] of Object.entries(resolved.tokens)) {
    if (!investmentTxCache || investmentTxCache.accessToken !== accessToken || investmentTxCache.itemId !== itemId) {
      investmentTxCache = await readInvestmentTransactions(accessToken, itemId, { fetchImpl })
    }
    transactions.push(...investmentTxCache.transactions)
    if (investmentTxCache.investmentTransactionsError) itemsWithError.push({ itemId, error: investmentTxCache.investmentTransactionsError })
  }
  return { transactions, itemsWithError }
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

export function buildPayload({ accounts, transactions, windowFrom, windowTo, holdings = [], investmentTransactions = [], removedTransactionIds = [], syncedAt = new Date().toISOString() }) {
  return {
    format: 'levels-linked-v1',
    source: SOURCE,
    scope: 'institution',
    syncedAt,
    windowFrom,
    windowTo,
    institutions: [{ id: 'plaid', institutionId: 'plaid', name: 'Plaid', status: 'ok', updatedAt: syncedAt }],
    accounts,
    holdings,
    investmentTransactions,
    transactions,
    ...(removedTransactionIds.length ? { removedTransactionIds } : {}),
  }
}

/* ---------- connect-flow helpers (used by server routes) ---------- */

/** Create a Plaid Link token. itemId optional: if given, creates an update-mode
 * link token for reconnecting that item. Returns { link_token }. */
export async function createLinkToken({ itemId, fetchImpl = fetch } = {}) {
  const creds = await getPlaidCredentials()
  if (!creds) {
    const err = new Error('PLAID_NOT_CONFIGURED')
    err.code = 'PLAID_NOT_CONFIGURED'
    throw err
  }
  const body = {
    client_name: 'Levels',
    user: { client_user_id: 'levels-user' },
    products: ['transactions'],
    // Investments consent is requested but not required: banks that lack
    // investments still link fine; items that support it can be re-consented
    // via update-mode Link if holdings/transactions come back empty.
    additional_consented_products: ['investments'],
    country_codes: ['US', 'CA'],
    language: 'en',
  }
  if (itemId) {
    body.access_token = await getPlaidAccessToken(itemId)
    // Update mode: Plaid rejects `products` here; consent comes from additional_consented_products.
    delete body.products
  }
  const data = await plaidApi('/link/token/create', body, { fetchImpl })
  return { link_token: data.link_token }
}

/** Exchange a public_token for an access_token and store it in the Keychain. */
export async function exchangePublicToken(publicToken, { institutionName, institutionId, fetchImpl = fetch } = {}) {
  const data = await plaidApi('/item/public_token/exchange', { public_token: publicToken }, { fetchImpl })
  const accessToken = data.access_token
  const itemId = data.item_id
  await setPlaidAccessToken(accessToken, itemId)
  if (institutionName) {
    const prev = getPlaidItemsMeta()[itemId] ?? {}
    setPlaidItemMeta(itemId, { ...prev, institutionName, institutionId: institutionId ?? prev.institutionId ?? null, accounts: prev.accounts ?? [] })
  }
  syncCache = null
  holdingsCache = null
  investmentTxCache = null
  clearCursor(itemId) // new item: start with a full sync
  return { access_token: accessToken, item_id: itemId }
}

/** Remove one Plaid item and clear its stored access token. itemId optional;
 * if omitted, removes the legacy single token. */
export async function removeItem(itemId, { fetchImpl = fetch } = {}) {
  const accessToken = await getPlaidAccessToken(itemId)
  if (accessToken) {
    try {
      await plaidApi('/item/remove', { access_token: accessToken }, { fetchImpl })
    } catch {
      /* item may already be removed — still clear local state */
    }
  }
  await deletePlaidAccessToken(itemId)
  syncCache = null
  clearCursor(itemId)
}

/** Check whether any cursor file exists (legacy or per-item). */
async function hasAnyCursor() {
  try {
    fs.accessSync(LEGACY_CURSOR_FILE)
    return true
  } catch {
    /* no legacy cursor */
  }
  try {
    const { readdirSync } = await import('node:fs')
    for (const name of readdirSync(RUN_DIR)) {
      if (name.startsWith('plaid-cursor-') && name.endsWith('.json')) return true
    }
  } catch {
    /* RUN_DIR may not exist yet */
  }
  return false
}

/** Get the current sync status: configured, connected items, cursor state. */
export async function status() {
  const configured = await isPlaidConfigured()
  const resolved = await resolveAccessTokens()
  const connected = resolved.mode !== 'none' && Object.keys(resolved.tokens).length > 0
  const itemIds = resolved.mode === 'multi' ? await getPlaidItemIds() : (resolved.mode === 'legacy' ? ['legacy'] : [])
  const metaMap = getPlaidItemsMeta()
  const items = itemIds.map((itemId) => {
    const m = metaMap[itemId]
    return {
      itemId,
      institutionName: m?.institutionName ?? 'Connected institution',
      accounts: Array.isArray(m?.accounts) ? m.accounts : [],
    }
  })
  return { configured, connected, itemIds, items, hasCursor: await hasAnyCursor() }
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
  readHoldings: readHoldingsForAll,
  readInvestmentTransactions: readInvestmentTransactionsForAll,
  dedupeTransactions,
  withLastKnownBalances,
  buildPayload,
}

export default provider

/** Test-only: reset the per-run sync caches so each test starts fresh. */
export function __resetSyncCache() {
  syncCache = null
  holdingsCache = null
  investmentTxCache = null
}
