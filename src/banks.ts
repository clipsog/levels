/**
 * Banks Levels can connect to (GET /api/banks) and the actions on one bank:
 * connect / sign in again (a visible window opens on the bank's own sign-in page),
 * sync now (headless), and disconnect. Every call goes to the local Levels server only.
 */
import { round } from './format.ts'

const HDR = { 'x-levels': '1' }

export type BankInfo = {
  id: string
  name: string
  loginUrl: string
  tuned: boolean
  beta: boolean
  status: string
  connected: boolean
  hasProfile: boolean
  learned: boolean
  accounts: number
  lastSync: string | null
  lastResult: { at: string | null; ok: boolean; code: string | null } | null
  needsSignIn: boolean
  running: boolean
  headed: boolean
  progress: { phase: string; message: string; at: string } | null
}

export type KeychainStatus = {
  exists: boolean
  username: string | null
}

type Resp = { status: number; data: Record<string, unknown> }

async function call(method: string, url: string, body?: unknown): Promise<Resp> {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { ...HDR, 'content-type': 'application/json' } : HDR,
      body: body ? JSON.stringify(body) : undefined,
    })
    let data: Record<string, unknown> = {}
    try {
      data = await res.json()
    } catch {
      /* empty */
    }
    return { status: res.status, data }
  } catch {
    return { status: 0, data: { error: 'Levels server is not reachable.' } }
  }
}

export async function fetchBanks(): Promise<BankInfo[] | null> {
  const r = await call('GET', '/api/banks')
  return r.status === 200 && Array.isArray(r.data.banks) ? (r.data.banks as BankInfo[]) : null
}

function runError(r: Resp): string | null {
  if (r.status === 200 && r.data.ok === true) return null
  return String(r.data.error ?? `Request failed (${r.status}).`)
}

/** Opens a window on the bank's real sign-in page; you sign in (with 2FA), Levels learns the pages and syncs. */
export async function connectBank(id: string): Promise<string | null> {
  return runError(await call('POST', '/api/bank-sync/run', { bank: id, headed: true }))
}

export async function syncBank(id: string): Promise<string | null> {
  return runError(await call('POST', '/api/bank-sync/run', { bank: id, headed: false }))
}

export async function disconnectBank(id: string, removeData: boolean): Promise<string | null> {
  const r = await call('DELETE', `/api/banks/${encodeURIComponent(id)}`, { confirm: id, removeData })
  return runError(r)
}

/** Keychain management for bank login credentials. */

/** Check if credentials exist for a bank and get the username. */
export async function fetchKeychainStatus(bankId: string): Promise<KeychainStatus | null> {
  const r = await call('GET', `/api/keychain/${encodeURIComponent(bankId)}`)
  if (r.status !== 200) return null
  return { exists: !!r.data.exists, username: (r.data.username as string) ?? null }
}

/** Save or update credentials for a bank in the macOS Keychain. */
export async function saveKeychainCredentials(bankId: string, username: string, password: string): Promise<string | null> {
  const r = await call('POST', `/api/keychain/${encodeURIComponent(bankId)}`, { username, password })
  return runError(r)
}

/** Remove credentials for a bank from the macOS Keychain. */
export async function deleteKeychainCredentials(bankId: string): Promise<string | null> {
  const r = await call('DELETE', `/api/keychain/${encodeURIComponent(bankId)}`)
  return runError(r)
}

/** Submit a 2FA code for a pending request. */
export async function submitTwofaCode(bankId: string, code: string): Promise<string | null> {
  const r = await call('PUT', `/api/keychain/${encodeURIComponent(bankId)}/twofa`, { code })
  return runError(r)
}

/** Plaid integration. */

export type PlaidConnectedItem = {
  itemId: string
  institutionName: string
  accounts: Array<{ name: string; subtype: string; type: string }>
}

export type PlaidStatus = {
  ok: boolean
  configured: boolean
  connected: boolean
  hasCursor: boolean
  itemIds: string[]
  items?: PlaidConnectedItem[]
}

export type PlaidLinkToken = {
  ok: boolean
  link_token: string
}

export type PlaidExchangeToken = {
  ok: boolean
  access_token: string
  item_id: string
}

export type PlaidSyncResult = {
  ok: boolean
  syncedAt: string
  accounts: number
  transactionsReceived: number
  transactionsAdded: number
  transactionsStored: number
  removedTransactions: number
  holdingsReceived: number
  investmentTransactionsReceived: number
  investmentItemsWithError: string[]
  carriedBalances: string[]
  omittedAccounts: string[]
  wouldAdd: number
}

/** Auto-resync setting. */
export type PlaidAutosync = {
  ok: boolean
  enabled: boolean
  intervalMs: number
}

/** Check whether Plaid is configured (client_id/secret in Keychain) and connected (access token stored). */
export async function fetchPlaidStatus(): Promise<PlaidStatus | null> {
  const r = await call('GET', '/api/plaid/status')
  return r.status === 200 ? (r.data as PlaidStatus) : null
}

/** Create a Plaid Link token for the app to open Plaid Link.
 *  When `itemId` is given, creates an update-mode token for that item. */
export async function createPlaidLinkToken(itemId?: string): Promise<PlaidLinkToken | null> {
  const r = await call('POST', '/api/plaid/link-token', itemId ? { item_id: itemId } : undefined)
  return r.status === 200 ? (r.data as PlaidLinkToken) : null
}

/** Exchange a Plaid Link public_token for an access_token, stored in the macOS Keychain. */
export async function exchangePlaidPublicToken(
  publicToken: string,
  institution?: { name?: string; id?: string },
): Promise<PlaidExchangeToken | null> {
  const r = await call('POST', '/api/plaid/exchange-token', {
    public_token: publicToken,
    institution_name: institution?.name,
    institution_id: institution?.id,
  })
  return r.status === 200 ? (r.data as PlaidExchangeToken) : null
}

/** Sync Plaid accounts + transactions via the Plaid API, POST the payload to /api/bank-sync. */
export async function syncPlaid(): Promise<PlaidSyncResult | null> {
  const r = await call('POST', '/api/plaid/sync')
  return r.status === 200 ? (r.data as PlaidSyncResult) : null
}

/** Get the current auto-resync setting. */
export async function fetchPlaidAutosync(): Promise<PlaidAutosync | null> {
  const r = await call('GET', '/api/plaid/autosync')
  return r.status === 200 ? (r.data as PlaidAutosync) : null
}

/** Enable or disable auto-resync. */
export async function setPlaidAutosync(enabled: boolean): Promise<PlaidAutosync | null> {
  const r = await call('POST', '/api/plaid/autosync', { enabled })
  return r.status === 200 ? (r.data as PlaidAutosync) : null
}

/** Disconnect Plaid: remove the item (or one item_id) and clear the access token. */
export async function disconnectPlaid(removeData?: boolean, itemId?: string): Promise<string | null> {
  const r = await call('DELETE', '/api/plaid', { removeData, item_id: itemId })
  return runError(r)
}

/** Fetch market chart data for a symbol from the local market proxy. */
export type MarketChartPoint = { t: number; price: number }
export type MarketChartResult = {
  ok: boolean
  symbol: string
  resolvedSymbol: string
  currency: string
  range: string
  rangeLabel: string
  marketState: string
  regularMarketPrice: number | null
  previousClose: number | null
  points: MarketChartPoint[]
  error?: string
}

export async function fetchMarketChart({
  symbol,
  range = '1Y',
  type = 'equity',
  currency = 'CAD',
}: {
  symbol: string
  range?: string
  type?: string
  currency?: string
}): Promise<MarketChartResult | null> {
  const qs = new URLSearchParams({ symbol, range, type, currency }).toString()
  const r = await call('GET', `/api/market/chart?${qs}`)
  if (r.status !== 200) return null
  return r.data as MarketChartResult
}

export type NetWorthPoint = { t: number; netWorth: number }

const NETWORTH_RANGE_LABEL: Record<string, string> = {
  '1W': 'past week',
  '1M': 'past month',
  '3M': 'past 3 months',
  '6M': 'past 6 months',
  YTD: 'year to date',
  '1Y': 'past year',
  ALL: 'all time',
}

const NETWORTH_FETCH_RANGE: Record<string, string> = {
  '1W': '1M',
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  YTD: 'YTD',
  '1Y': '1Y',
  ALL: '10Y',
}

function rangeStartMs(range: string, now: number): number {
  const day = 86_400_000
  switch (range) {
    case '1W': return now - 7 * day
    case '1M': return now - 30 * day
    case '3M': return now - 90 * day
    case '6M': return now - 180 * day
    case '1Y': return now - 365 * day
    case 'YTD': {
      const y = new Date(now).getUTCFullYear()
      return new Date(Date.UTC(y, 0, 1)).getTime()
    }
    case 'ALL':
    default: return 0
  }
}

/** Build a historical net-worth series by combining recorded snapshots with
 * market price history for non-cash holdings (scaled by quantity) plus current
 * cash minus debt. Timestamps are strictly ascending and deduplicated. */
export async function buildNetWorthSeries({
  history,
  holdings,
  cash,
  debt,
  range,
  currency = 'CAD',
}: {
  history: Array<{ at: string; netWorth?: number }>
  holdings: Array<{ ticker: string; qty: number }>
  cash: number
  debt: number
  range: string
  currency?: string
}): Promise<{ ok: boolean; points: NetWorthPoint[]; range: string; rangeLabel: string }> {
  const now = Date.now()
  const startMs = rangeStartMs(range, now)
  const fetchRange = NETWORTH_FETCH_RANGE[range] ?? '1Y'

  // Ground-truth anchors from recorded history (within range), ascending.
  const anchors = history
    .filter((h) => h.netWorth != null && Number.isFinite(h.netWorth))
    .map((h) => ({ t: Date.parse(h.at), netWorth: h.netWorth }))
    .filter((h) => Number.isFinite(h.t) && h.t >= startMs && h.t <= now)
    .sort((a, b) => a.t - b.t)

  const holdingSeries: Array<{ qty: number; points: MarketChartPoint[] }> = []
  for (const h of holdings.filter((h) => h.ticker && h.qty > 0)) {
    const res = await fetchMarketChart({ symbol: h.ticker, range: fetchRange, type: 'equity', currency })
    if (!res || !res.ok || !res.points.length) continue
    holdingSeries.push({ qty: h.qty, points: res.points.filter((p) => p.t >= startMs && p.t <= now) })
  }

  const tsSet = new Set<number>()
  anchors.forEach((a) => tsSet.add(a.t))
  holdingSeries.forEach((s) => s.points.forEach((p) => tsSet.add(p.t)))
  tsSet.add(now)
  const times = [...tsSet].sort((a, b) => a - b)

  // Subsample if too many points for the chart to stay snappy.
  const maxPoints = 600
  let step = 1
  if (times.length > maxPoints) step = Math.ceil(times.length / maxPoints)

  const points: NetWorthPoint[] = []
  const lastIdx = holdingSeries.map(() => 0)
  for (let i = 0; i < times.length; i += step) {
    const t = times[i]
    let inv = 0
    holdingSeries.forEach((s, si) => {
      const pts = s.points
      let idx = lastIdx[si]
      while (idx + 1 < pts.length && pts[idx + 1].t <= t) idx++
      lastIdx[si] = idx
      if (pts.length && idx < pts.length && pts[idx].t <= t) {
        inv += s.qty * pts[idx].price
      }
    })
    const anchor = anchors.find((a) => a.t === t)
    const netWorth = anchor != null ? (anchor.netWorth ?? 0) : inv + cash - debt
    points.push({ t, netWorth })
  }

  return {
    ok: points.length > 0,
    points,
    range,
    rangeLabel: NETWORTH_RANGE_LABEL[range] ?? range,
  }
}

/** Two-letter badge text for a bank (no logos are downloaded). */
export function monogram(name: string): string {
  const words = name.replace(/[^A-Za-zÀ-ÿ ]/g, ' ').split(/\s+/).filter(Boolean)
  // Acronym names (TD, RBC, BMO, CIBC) keep their letters.
  if (words[0] && /^[A-Z]{2,4}$/.test(words[0])) return words[0]
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
  return (words[0] ?? '?').slice(0, 2).toUpperCase()
}

const TONES = ['#4c9bff', '#3ddc7a', '#f2b54a', '#c08bff', '#ff8a65', '#4dd0e1', '#f06292']
export function toneOf(id: string): string {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return TONES[h % TONES.length]
}

/** Build live net-worth history points: keeps existing historical snapshot
 * points (strictly before now) and appends the current live net-worth value
 * as the latest point, so the chart always ends with the real-time number.
 *
 * Live net worth = cash + sum(qty × currentPrice for each holding) − debt.
 */
export function selectLiveNetWorthHistory({
  history,
  holdings,
  cash,
  debt,
  quotes,
  now = Date.now(),
}: {
  history: NetWorthPoint[]
  holdings: Array<{ ticker: string; qty: number }>
  cash: number
  debt: number
  quotes: Map<string, { currentPrice: number }>
  now?: number
}): NetWorthPoint[] {
  let liveInv = 0
  for (const h of holdings.filter((h) => h.ticker && h.qty > 0)) {
    const q = quotes.get(h.ticker)
    if (q && Number.isFinite(q.currentPrice)) liveInv += h.qty * q.currentPrice
  }
  const liveNetWorth = round(cash + liveInv - debt)

  const livePoints = history
    .filter((p) => Number.isFinite(p.t) && p.t < now)
    .concat({ t: now, netWorth: liveNetWorth })

  return livePoints
}
