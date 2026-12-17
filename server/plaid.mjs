/**
 * Plaid server routes (server/plaid.mjs).
 * Loopback only (guard: loopback + local origin + x-levels header).
 *   GET    /api/plaid/status        — is Plaid configured and connected?
 *   POST   /api/plaid/link-token    — create a Plaid Link token
 *   POST   /api/plaid/exchange-token — exchange public_token for access_token
 *   POST   /api/plaid/sync          — sync all Plaid items, POST to /api/bank-sync
 *   GET    /api/plaid/autosync      — get auto-resync setting
 *   POST   /api/plaid/autosync      — toggle auto-resync ({ enabled: boolean })
 *   DELETE /api/plaid               — remove one Plaid item
 * Plaid credentials and per-item access tokens live only in the macOS Keychain
 * (service 'levels-plaid'). Never in repo, .env, logs, or SQLite.
 * Environment defaults to Sandbox (PLAID_ENV).
 */
import { isLoopback } from './linked.mjs'
import {
  isLoggedIn, ensureLogin, listAccounts, readTransactions, dedupeTransactions,
  withLastKnownBalances, buildPayload, createLinkToken, exchangePublicToken,
  removeItem, status as plaidStatus,
  readHoldingsForAll, readInvestmentTransactionsForAll,
} from '../scripts/bank-sync/providers/plaid.mjs'
import { getProvider, safeBankId } from '../scripts/bank-sync/providers/index.mjs'
import { loadState, saveState } from './storage.mjs'

const HDR = { 'x-levels': '1' }
const PROFILE_KEY = process.env.LEVELS_PROFILE_KEY ?? 'default'
const AUTOSYNC_KEY = `${PROFILE_KEY}:plaid-autosync`
const AUTOSYNC_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

let autosyncTimer = null

function guard(req, res, next) {
  const origin = req.get('origin')
  const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
  if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
    res.status(403).json({ error: 'only available from Levels on this Mac' })
    return
  }
  next()
}

async function requireConfigured(res) {
  const st = await plaidStatus()
  if (!st.configured) {
    res.status(400).json({ error: 'Plaid not configured — add Plaid client_id and secret to the macOS Keychain (service levels-plaid), then restart Levels.' })
    return false
  }
  return true
}

/** Core sync logic shared by manual sync and auto-resync. Returns the sync result object. */
async function runSync({ port }) {
  const st = await plaidStatus()
  if (!st.configured) throw Object.assign(new Error('Plaid not configured'), { code: 'PLAID_NOT_CONFIGURED' })
  if (!st.connected) throw Object.assign(new Error('Plaid not connected'), { code: 'NOT_CONNECTED' })

  const windowDays = Number(process.env.LEVELS_SYNC_WINDOW_DAYS ?? 90)
  const windowTo = new Date().toISOString().slice(0, 10)
  const windowFrom = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10)

  const { accounts, txOnly } = await listAccounts(null)
  let allTxs = []
  let allRemoved = []
  let allModified = []
  for (const account of [...accounts, ...txOnly]) {
    const { transactions, removed = [], modified = [] } = await readTransactions(null, account, { since: windowFrom })
    allTxs.push(...transactions)
    allRemoved.push(...removed)
    allModified.push(...modified)
  }
  const removedIds = [...new Set(allRemoved)]
  const modifiedTxs = allModified
  const { list: txs } = dedupeTransactions([...allTxs, ...modifiedTxs])

  // Holdings + investment transactions for investment accounts (Plaid investments product).
  let holdings = []
  let investmentTransactions = []
  let investmentItemsWithError = []
  try {
    const holdingsResult = await readHoldingsForAll()
    holdings = holdingsResult.holdings
    investmentItemsWithError = holdingsResult.itemsWithError
  } catch {
    /* holdings read failed entirely — continue with empty holdings */
  }
  try {
    const invTxResult = await readInvestmentTransactionsForAll()
    investmentTransactions = invTxResult.transactions
    investmentItemsWithError = [...investmentItemsWithError, ...invTxResult.itemsWithError]
  } catch {
    /* investment transactions read failed entirely — continue with empty */
  }

  const stored = await loadState(`${PROFILE_KEY}:linked`)
  const storedIds = new Set((stored?.transactions ?? []).map((t) => t.id))
  const wouldAdd = txs.filter((t) => !storedIds.has(t.id)).length

  const { accounts: payloadAccounts, carried, omitted } = withLastKnownBalances(accounts, txOnly, stored?.accounts ?? [])
  const payload = buildPayload({ accounts: payloadAccounts, transactions: txs, windowFrom, windowTo, holdings, investmentTransactions, removedTransactionIds: removedIds })

  const res2 = await fetch(`http://127.0.0.1:${port}/api/bank-sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const out = await res2.json().catch(() => ({}))
  if (!res2.ok) throw Object.assign(new Error(`Import failed: ${res2.status}`), { status: res2.status, data: out })

  return {
    ok: true,
    syncedAt: payload.syncedAt,
    accounts: payloadAccounts.length,
    transactionsReceived: txs.length,
    transactionsAdded: out.transactionsAdded,
    transactionsStored: out.transactionsStored,
    removedTransactions: removedIds.length,
    holdingsReceived: holdings.length,
    investmentTransactionsReceived: investmentTransactions.length,
    investmentItemsWithError: investmentItemsWithError.map((i) => i.itemId),
    carriedBalances: carried,
    omittedAccounts: omitted,
    wouldAdd,
  }
}

function startAutosync({ port }) {
  if (autosyncTimer) clearInterval(autosyncTimer)
  autosyncTimer = setInterval(async () => {
    try {
      await runSync({ port })
    } catch (err) {
      // Auto-resync failures are logged but never surface to the user.
      console.error('[levels] Plaid auto-resync failed:', err.message)
    }
  }, AUTOSYNC_INTERVAL_MS)
  // Unref so the timer doesn't keep the process alive.
  if (autosyncTimer.unref) autosyncTimer.unref()
}

function stopAutosync() {
  if (autosyncTimer) {
    clearInterval(autosyncTimer)
    autosyncTimer = null
  }
}

export function registerPlaidRoutes(app, { loadLinked, saveLinked, port = 8787 } = {}) {
  app.use('/api/plaid', guard)

  /** GET /api/plaid/status — configured + connected items state. */
  app.get('/api/plaid/status', async (_req, res) => {
    try {
      const st = await plaidStatus()
      res.json({ ok: true, ...st })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/plaid/link-token — create a Link token for the app to open Plaid Link. */
  app.post('/api/plaid/link-token', async (req, res) => {
    try {
      if (!(await requireConfigured(res))) return
      const { item_id } = req.body ?? {}
      const { link_token } = await createLinkToken(item_id ? { itemId: item_id } : {})
      res.json({ ok: true, link_token })
    } catch (err) {
      if (err.code === 'PLAID_NOT_CONFIGURED') {
        res.status(400).json({ error: String(err) })
      } else {
        res.status(500).json({ error: String(err) })
      }
    }
  })

  /** POST /api/plaid/exchange-token — body: { public_token } */
  app.post('/api/plaid/exchange-token', async (req, res) => {
    try {
      if (!(await requireConfigured(res))) return
      const { public_token, institution_name, institution_id } = req.body ?? {}
      if (!public_token || typeof public_token !== 'string') {
        res.status(400).json({ error: 'public_token is required' })
        return
      }
      const out = await exchangePublicToken(public_token, { institutionName: institution_name, institutionId: institution_id })
      res.json({ ok: true, ...out })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/plaid/sync — sync all Plaid items' accounts + transactions. */
  app.post('/api/plaid/sync', async (req, res) => {
    try {
      const result = await runSync({ port })
      res.json(result)
    } catch (err) {
      if (err.code === 'ITEM_LOGIN_REQUIRED' || err.code === 'ITEM_NOT_FOUND' || err.messageFromPlaid === 'ITEM_LOGIN_REQUIRED') {
        res.status(409).json({ error: 'Plaid item needs re-auth — connect via Plaid Link again.', code: 'NEEDS_SIGNIN' })
        return
      }
      if (err.code === 'INSTITUTION_NOT_SUPPORTED') {
        res.status(400).json({ error: 'This institution is not supported by Plaid.', code: 'INSTITUTION_NOT_SUPPORTED' })
        return
      }
      if (err.code === 'RATE_LIMIT_EXCEEDED' || err.status === 429) {
        res.status(429).json({ error: 'Plaid rate limit exceeded — try again shortly.', code: 'RATE_LIMIT_EXCEEDED' })
        return
      }
      if (err.code === 'INVALID_CREDENTIALS' || err.code === 'INVALID_KEY') {
        res.status(401).json({ error: 'Invalid Plaid credentials — check client_id/secret in the macOS Keychain (service levels-plaid).', code: 'INVALID_KEYS' })
        return
      }
      if (err.code === 'PRODUCTION_NOT_APPROVED' || (err.messageFromPlaid && /not approved|production/i.test(err.messageFromPlaid))) {
        res.status(403).json({ error: 'This institution is not approved for Production — use Sandbox or request access in the Plaid Dashboard.', code: 'PRODUCTION_NOT_APPROVED' })
        return
      }
      if (err.code === 'PLAID_NOT_CONFIGURED') {
        res.status(400).json({ error: String(err) })
        return
      }
      if (err.code === 'NOT_CONNECTED') {
        res.status(409).json({ error: 'Plaid not connected — connect via Plaid Link first.', code: 'NOT_CONNECTED' })
        return
      }
      res.status(500).json({ error: String(err) })
    }
  })

  /** GET /api/plaid/autosync — current auto-resync setting. */
  app.get('/api/plaid/autosync', async (_req, res) => {
    try {
      const state = await loadState(AUTOSYNC_KEY)
      res.json({ ok: true, enabled: !!state?.enabled, intervalMs: AUTOSYNC_INTERVAL_MS })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/plaid/autosync — enable or disable auto-resync. Body: { enabled: boolean }. */
  app.post('/api/plaid/autosync', async (req, res) => {
    try {
      const { enabled } = req.body ?? {}
      if (typeof enabled !== 'boolean') {
        res.status(400).json({ error: 'enabled (boolean) is required' })
        return
      }
      await saveState(AUTOSYNC_KEY, { enabled, updatedAt: new Date().toISOString() })
      if (enabled) {
        startAutosync({ port })
      } else {
        stopAutosync()
      }
      res.json({ ok: true, enabled })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** DELETE /api/plaid — disconnect: remove one item or the legacy single token. */
  app.delete('/api/plaid', async (req, res) => {
    try {
      const { item_id, removeData } = req.body ?? {}
      await removeItem(item_id)
      if (removeData === true) {
        const { removeInstitution } = await import('./linked.mjs')
        const linked = await loadState(`${PROFILE_KEY}:linked`)
        const r = removeInstitution(linked, 'plaid')
        if (r.removedAccounts || r.removedTransactions) await saveState(`${PROFILE_KEY}:linked`, r.linked)
      }
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })
}

/** Backwards-compatible name for the banks route list (Plaid shows up via the provider registry). */
export function plaidProvider() {
  return getProvider('plaid')
}

export { startAutosync, stopAutosync, runSync, AUTOSYNC_INTERVAL_MS }
