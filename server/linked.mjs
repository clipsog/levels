/**
 * Linked (read-only bank) data for Levels.
 * Lives in its own app_state row (`<profile>:linked`) so the UI's full-state saves
 * can never overwrite it, and it never touches manual entries.
 */

const KEEP_DAYS = 183

function isoDaysBefore(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

export function validateSync(body) {
  if (!body || typeof body !== 'object') return 'body must be a JSON object'
  if (body.format !== 'levels-linked-v1') return 'format must be "levels-linked-v1"'
  for (const key of ['institutions', 'accounts', 'transactions']) {
    if (!Array.isArray(body[key])) return `${key} must be an array`
  }
  for (const t of body.transactions) {
    if (!t || typeof t.id !== 'string' || !t.id || typeof t.date !== 'string' || typeof t.amount !== 'number') return 'every transaction needs id, date and numeric amount'
  }
  for (const a of body.accounts) {
    if (!a || typeof a.id !== 'string' || typeof a.balance !== 'number') return 'every account needs id and numeric balance'
  }
  if (body.removedTransactionIds && !Array.isArray(body.removedTransactionIds)) return 'removedTransactionIds must be an array'
  return null
}

const instIdOf = (x) => (x && (x.institutionId || x.id)) || ''

/**
 * Merge an incoming sync into what is stored: dedupe transactions by provider id.
 *
 * Two scopes:
 * - default (Finance connector / webhook payloads): the payload is a full snapshot,
 *   so stored accounts and institutions are REPLACED by the incoming ones.
 * - `scope: 'institution'` (local bank sync, one bank per run): only that bank's
 *   accounts, institution entry and holdings are replaced; other banks are kept,
 *   and only that bank's pending transactions are dropped before re-adding.
 */
export function mergeLinked(prev, inc) {
  const p = prev && typeof prev === 'object' ? prev : {}
  const windowTo = inc.windowTo || new Date().toISOString().slice(0, 10)
  const windowFrom = inc.windowFrom || isoDaysBefore(windowTo, 90)
  const cutoff = isoDaysBefore(windowTo, KEEP_DAYS)
  const perBank = inc.scope === 'institution' && Array.isArray(inc.institutions) && inc.institutions.length === 1
  const instId = perBank ? instIdOf(inc.institutions[0]) : ''
  // Accounts whose pending transactions this sync may replace.
  const scopeAccounts = perBank
    ? new Set([...(p.accounts ?? []).filter((a) => a.institutionId === instId).map((a) => a.id), ...inc.accounts.map((a) => a.id)])
    : null
  const inScope = (t) => !scopeAccounts || scopeAccounts.has(t.accountId)

  const mergeById = (oldList, newList) => {
    const map = new Map()
    const known = new Set((oldList ?? []).map((t) => t.id))
    for (const t of oldList ?? []) {
      // A pending item inside the new window is either re-sent (still pending) or replaced by its posted version.
      if (t.pending && t.date >= windowFrom && inScope(t)) continue
      map.set(t.id, t)
    }
    let added = 0
    for (const t of newList ?? []) {
      if (!known.has(t.id)) added++
      map.set(t.id, t)
    }
    const list = [...map.values()].filter((t) => t.date >= cutoff).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    return { list, added }
  }

  const tx = mergeById(p.transactions, inc.transactions)
  const inv = mergeById(p.investmentTransactions, inc.investmentTransactions)
  const incHoldings = Array.isArray(inc.holdings) ? inc.holdings : []
  let holdings = incHoldings
  let institutions = inc.institutions
  let accounts = inc.accounts
  if (perBank) {
    const keptAccounts = (p.accounts ?? []).filter((a) => a.institutionId !== instId)
    const keptIds = new Set(keptAccounts.map((a) => a.id))
    institutions = [...(p.institutions ?? []).filter((i) => instIdOf(i) !== instId), ...inc.institutions]
    accounts = [...keptAccounts, ...inc.accounts]
    holdings = [...(p.holdings ?? []).filter((h) => keptIds.has(h.accountId)), ...incHoldings]
  }

  // Net-worth snapshot for the history entry (cash + investments - debt).
  const syncAccounts = Array.isArray(inc.accounts) ? inc.accounts : []
  const cash = syncAccounts
    .filter((a) => a && a.class === 'cash')
    .reduce((sum, a) => sum + Number(a.balance || 0), 0)
  const investments = syncAccounts
    .filter((a) => a && a.class === 'investment')
    .reduce((sum, a) => sum + Number(a.balance || 0), 0)
  const debt = syncAccounts
    .filter((a) => a && a.class === 'liability')
    .reduce((sum, a) => sum + Number(a.balance || 0), 0)
  const netWorth = cash + investments - debt

  // Remove transactions that the source reports as removed (e.g. Plaid /transactions/sync removed array).
  const removedIds = new Set(Array.isArray(inc.removedTransactionIds) ? inc.removedTransactionIds : [])
  const removedCount = removedIds.size
  let finalTransactions = tx.list
  if (removedCount > 0) {
    finalTransactions = tx.list.filter((t) => !removedIds.has(t.id))
  }
  const entry = {
    at: inc.syncedAt || new Date().toISOString(),
    ...(perBank ? { bank: instId } : {}),
    accounts: inc.accounts.length,
    received: inc.transactions.length,
    added: tx.added,
    removed: removedCount,
    window: [windowFrom, windowTo],
    netWorth,
    cash,
    investments,
    debt,
  }
  return {
    version: 1,
    syncedAt: entry.at,
    source: inc.source || 'Finance connector (Plaid), read-only, via Grok Bot',
    windowFrom: p.windowFrom && p.windowFrom < windowFrom && p.windowFrom >= cutoff ? p.windowFrom : windowFrom,
    windowTo,
    institutions,
    accounts,
    holdings,
    transactions: finalTransactions,
    investmentTransactions: inv.list,
    history: [...(p.history ?? []), entry].slice(-60),
  }
}

/** Remove one bank's accounts, institution entry, holdings and transactions (Disconnect with "remove its data"). */
export function removeInstitution(prev, instId) {
  if (!prev || typeof prev !== 'object') return { linked: prev ?? null, removedAccounts: 0, removedTransactions: 0 }
  const ids = new Set((prev.accounts ?? []).filter((a) => a.institutionId === instId).map((a) => a.id))
  const keepTx = (list) => (list ?? []).filter((t) => !ids.has(t.accountId))
  const transactions = keepTx(prev.transactions)
  return {
    linked: {
      ...prev,
      institutions: (prev.institutions ?? []).filter((i) => instIdOf(i) !== instId),
      accounts: (prev.accounts ?? []).filter((a) => !ids.has(a.id)),
      holdings: (prev.holdings ?? []).filter((h) => !ids.has(h.accountId)),
      transactions,
      investmentTransactions: keepTx(prev.investmentTransactions),
    },
    removedAccounts: ids.size,
    removedTransactions: (prev.transactions ?? []).length - transactions.length,
  }
}

export function isLoopback(req) {
  const ip = req.socket?.remoteAddress ?? ''
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
}
