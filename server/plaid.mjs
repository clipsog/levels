/**
 * Plaid server routes (server/plaid.mjs).
 * Loopback only (guard: loopback + local origin + x-levels header).
 *   GET    /api/plaid/status        — is Plaid configured (client_id/secret in Keychain) and connected (access tokens stored)?
 *   POST   /api/plaid/link-token    — create a Plaid Link token for the app to open Plaid Link (body: { item_id? })
 *   POST   /api/plaid/exchange-token — exchange a Link public_token for an access_token, store it in the Keychain per item_id
 *   POST   /api/plaid/sync          — sync all Plaid items' accounts + transactions via the Plaid API, POST the payload to /api/bank-sync
 *   DELETE /api/plaid               — remove one Plaid item (query ?item_id=) or the legacy single token
 * Plaid credentials (client_id/secret) and per-item access tokens live only in the
 * macOS Keychain (service 'levels-plaid'). Never in repo, .env, logs, or SQLite.
 * Environment defaults to Sandbox (PLAID_ENV).
 */
import { isLoopback } from './linked.mjs'
import {
  isLoggedIn, ensureLogin, listAccounts, readTransactions, dedupeTransactions,
  withLastKnownBalances, buildPayload, createLinkToken, exchangePublicToken,
  removeItem, status as plaidStatus,
} from '../scripts/bank-sync/providers/plaid.mjs'
import { getProvider, safeBankId } from '../scripts/bank-sync/providers/index.mjs'

const HDR = { 'x-levels': '1' }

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

export function registerPlaidRoutes(app, { loadLinked, saveLinked, port = 8787 } = {}) {
  app.use(guard)

  /** GET /api/plaid/status — configured + connected items state. */
  app.get('/api/plaid/status', async (_req, res) => {
    try {
      const st = await plaidStatus()
      res.json({ ok: true, ...st })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/plaid/link-token — create a Link token for the app to open Plaid Link.
   *  Body: { item_id? } — if item_id given, creates an update-mode link token
   *  for reconnecting that item. */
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
      const { public_token } = req.body ?? {}
      if (!public_token || typeof public_token !== 'string') {
        res.status(400).json({ error: 'public_token is required' })
        return
      }
      const out = await exchangePublicToken(public_token)
      res.json({ ok: true, ...out })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/plaid/sync — sync all Plaid items' accounts + transactions,
   *  POST payload to /api/bank-sync. */
  app.post('/api/plaid/sync', async (req, res) => {
    try {
      const st = await plaidStatus()
      if (!st.configured) {
        res.status(400).json({ error: 'Plaid not configured — add Plaid client_id and secret to the macOS Keychain (service levels-plaid), then restart Levels.' })
        return
      }
      if (!st.connected) {
        res.status(409).json({ error: 'Plaid not connected — connect via Plaid Link first (POST /api/plaid/link-token, then exchange the public_token).' })
        return
      }

      const windowDays = Number(process.env.LEVELS_SYNC_WINDOW_DAYS ?? 90)
      const windowTo = new Date().toISOString().slice(0, 10)
      const windowFrom = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10)

      const { accounts, txOnly } = await listAccounts(null)
      let allTxs = []
      for (const account of [...accounts, ...txOnly]) {
        const { transactions } = await readTransactions(null, account, { since: windowFrom })
        allTxs.push(...transactions)
      }
      const { list: txs } = dedupeTransactions(allTxs)

      const stored = await loadLinked()
      const storedIds = new Set((stored?.transactions ?? []).map((t) => t.id))
      const wouldAdd = txs.filter((t) => !storedIds.has(t.id)).length

      const { accounts: payloadAccounts, carried, omitted } = withLastKnownBalances(accounts, txOnly, stored?.accounts ?? [])
      const payload = buildPayload({ accounts: payloadAccounts, transactions: txs, windowFrom, windowTo })

      const res2 = await fetch(`http://127.0.0.1:${port}/api/bank-sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const out = await res2.json().catch(() => ({}))
      if (!res2.ok) {
        res.status(500).json({ error: `Import failed: ${res2.status} ${out.error ?? JSON.stringify(out)}` })
        return
      }
      res.json({
        ok: true,
        syncedAt: payload.syncedAt,
        accounts: payloadAccounts.length,
        transactionsReceived: txs.length,
        transactionsAdded: out.transactionsAdded,
        transactionsStored: out.transactionsStored,
        carriedBalances: carried,
        omittedAccounts: omitted,
        wouldAdd,
      })
    } catch (err) {
      if (err.code === 'ITEM_LOGIN_REQUIRED' || err.code === 'ITEM_NOT_FOUND' || err.messageFromPlaid === 'ITEM_LOGIN_REQUIRED') {
        res.status(409).json({ error: 'Plaid item needs re-auth — connect via Plaid Link again.', code: 'NEEDS_SIGNIN' })
        return
      }
      if (err.code === 'PLAID_NOT_CONFIGURED') {
        res.status(400).json({ error: String(err) })
        return
      }
      res.status(500).json({ error: String(err) })
    }
  })

  /** DELETE /api/plaid — disconnect: remove one item (?item_id=) or the legacy
   *  single token, clear its access token, optionally remove linked data. */
  app.delete('/api/plaid', async (req, res) => {
    try {
      const { item_id, removeData } = req.body ?? {}
      await removeItem(item_id)
      if (removeData === true) {
        const { removeInstitution } = await import('./linked.mjs')
        const linked = await loadLinked()
        const r = removeInstitution(linked, 'plaid')
        if (r.removedAccounts || r.removedTransactions) await saveLinked(r.linked)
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
