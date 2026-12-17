/**
 * Market chart routes (server/market.mjs).
 * Loopback only (guard: loopback + local origin + x-levels header).
 *
 *   GET /api/market/chart — Yahoo Finance v8 chart proxy
 *     ?symbol=<TICKER>&range=<1D|1W|1M|3M|6M|YTD|1Y|5Y|10Y>&type=<equity|etf|cryptocurrency>&currency=<CAD|USD>
 *
 * Resolves a raw symbol to a Yahoo Finance candidate (e.g. XEQT → XEQT.TO for CAD),
 * fetches the closest candidate that returns valid close points, caches normalized
 * responses in memory per symbol|type|currency|range for cfg.ttlMs.
 *
 * No secrets, no keys, no user data. Yahoo Finance is a public endpoint; this is
 * the only outbound call the market chart makes, gated behind the loopback guard.
 */
import { isLoopback } from './linked.mjs'

const HDR = { 'x-levels': '1' }
const YAHOO_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart'
const UA = 'Levels/1.0 (https://levels.local; market chart) Mozilla/5.0'

/** Symbol candidate resolver, exported for tests. */
export function resolveSymbolCandidates(symbol, { type, currency }) {
  const s = String(symbol ?? '').trim().toUpperCase()
  if (!s || !/^[A-Z0-9.\-^=]{1,20}$/.test(s)) return []

  const cad = currency === 'CAD'
  let candidates

  if (type === 'cryptocurrency') {
    if (!s.includes('-')) {
      candidates = [`${s}-${cad ? 'CAD' : 'USD'}`, `${s}-USD`, s]
    } else {
      candidates = [s]
    }
  } else if (cad && !s.includes('.')) {
    candidates = [`${s}.TO`, `${s}.V`, s]
  } else {
    candidates = [s]
  }

  return [...new Set(candidates)]
}

/** Range -> Yahoo Finance v8 chart params, exported for tests. */
export const RANGE_CONFIG = {
  '1D': { range: '1d', interval: '5m', label: 'today', ttlMs: 60_000 },
  '1W': { range: '5d', interval: '15m', label: 'past week', ttlMs: 300_000 },
  '1M': { range: '1mo', interval: '1h', label: 'past month', ttlMs: 300_000 },
  '3M': { range: '3mo', interval: '1d', label: 'past 3 months', ttlMs: 1_800_000 },
  '6M': { range: '6mo', interval: '1d', label: 'past 6 months', ttlMs: 1_800_000 },
  YTD: { range: 'ytd', interval: '1d', label: 'year to date', ttlMs: 1_800_000 },
  '1Y': { range: '1y', interval: '1d', label: 'past year', ttlMs: 1_800_000 },
  '5Y': { range: '5y', interval: '1wk', label: 'past 5 years', ttlMs: 1_800_000 },
  '10Y': { range: '10y', interval: '1mo', label: 'past 10 years', ttlMs: 1_800_000 },
}

const VALID_RANGES = Object.keys(RANGE_CONFIG)

const cache = new Map()

function cacheGet(key) {
  const entry = cache.get(key)
  if (!entry) return null
  if (Date.now() > entry.expires) {
    cache.delete(key)
    return null
  }
  return entry.value
}

function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, expires: Date.now() + ttlMs })
}

/** Normalize a Yahoo Finance v8 chart response into chart points. */
function normalizeYahoo(body) {
  if (!body || typeof body !== 'object') return null
  const chart = body.chart
  if (!chart || !Array.isArray(chart.result) || chart.result.length === 0) return null
  const result = chart.result[0]
  if (!result || typeof result !== 'object') return null

  const meta = result.meta ?? {}
  const timestamp = result.timestamp ?? []
  const indicators = result.indicators
  if (!indicators || !Array.isArray(indicators.quote) || indicators.quote.length === 0) return null
  const close = indicators.quote[0]?.close ?? []
  if (!Array.isArray(close)) return null

  const points = []
  for (let i = 0; i < timestamp.length && i < close.length; i += 1) {
    const t = Number(timestamp[i])
    const p = Number(close[i])
    if (!Number.isFinite(t) || !Number.isFinite(p) || p <= 0) continue
    points.push({ t: t * 1000, price: p })
  }
  if (points.length === 0) return null

  return { points, meta: typeof meta === 'object' ? meta : {} }
}

/** Build the Yahoo Finance chart URL for a candidate symbol. */
function yahooUrl(candidate, range, interval) {
  return `${YAHOO_BASE}/${encodeURIComponent(candidate)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}&includePrePost=false`
}

/**
 * Pure fetchMarketChart: fetches + normalizes market chart data.
 * fetchImpl is injected so unit tests can mock with zero network calls.
 */
export async function fetchMarketChart({
  symbol,
  range = '1Y',
  type = 'equity',
  currency = 'CAD',
  fetchImpl = fetch,
} = {}) {
  const cleanSymbol = String(symbol ?? '').trim().toUpperCase()
  const cfg = RANGE_CONFIG[range] ?? RANGE_CONFIG['1Y']
  const candidates = resolveSymbolCandidates(cleanSymbol, { type, currency })
  if (candidates.length === 0) {
    return { ok: false, symbol: cleanSymbol, resolvedSymbol: cleanSymbol, currency, range, rangeLabel: cfg.label, marketState: 'UNKNOWN', regularMarketPrice: null, previousClose: null, points: [], error: 'Invalid symbol' }
  }

  const cacheKey = `${cleanSymbol}|${type}|${currency}|${range}`
  const cached = cacheGet(cacheKey)
  if (cached) return cached

  let lastError = ''
  let resolved = candidates[0]
  let points = []
  let meta = {}

  for (const candidate of candidates) {
    resolved = candidate
    try {
      const res = await fetchImpl(yahooUrl(candidate, cfg.range, cfg.interval), { headers: { 'User-Agent': UA } })
      if (!res.ok) {
        lastError = `Yahoo Finance returned ${res.status}`
        continue
      }
      const body = await res.json()
      const norm = normalizeYahoo(body)
      if (!norm) {
        lastError = 'No valid close points from Yahoo Finance'
        continue
      }
      points = norm.points
      meta = norm.meta
      break
    } catch (err) {
      lastError = err?.message || 'Yahoo Finance request failed'
    }
  }

  if (points.length === 0) {
    return { ok: false, symbol: cleanSymbol, resolvedSymbol: resolved, currency, range, rangeLabel: cfg.label, marketState: 'UNKNOWN', regularMarketPrice: null, previousClose: null, points: [], error: lastError || 'No market data available' }
  }

  const firstPrice = points[0].price
  const lastPrice = points[points.length - 1].price
  const previousClose = Number(meta.previousClose ?? points[0].price)
  const regularMarketPrice = Number(meta.regularMarketPrice ?? lastPrice)
  const marketState = meta.marketState ?? (type === 'cryptocurrency' ? 'CRYPTO' : 'REGULAR')

  const result = {
    ok: true,
    symbol: cleanSymbol,
    resolvedSymbol: resolved,
    currency,
    range,
    rangeLabel: cfg.label,
    marketState,
    regularMarketPrice: Number.isFinite(regularMarketPrice) ? regularMarketPrice : lastPrice,
    previousClose: Number.isFinite(previousClose) ? previousClose : firstPrice,
    points,
  }

  cacheSet(cacheKey, result, cfg.ttlMs)
  return result
}

/** Express route registration. */
export function registerMarketRoutes(app) {
  function guard(req, res, next) {
    const origin = req.get('origin')
    const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin ?? '')
    if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
      res.status(403).json({ error: 'only available from Levels on this Mac' })
      return
    }
    next()
  }

  app.use('/api/market', guard)

  app.get('/api/market/chart', async (req, res) => {
    try {
      const { symbol, range, type, currency } = req.query
      if (!symbol || typeof symbol !== 'string') {
        res.status(400).json({ error: 'symbol is required' })
        return
      }
      const out = await fetchMarketChart({ symbol, range, type, currency })
      if (!out.ok) {
        res.status(400).json({ error: out.error ?? 'No market data available', symbol: out.symbol, resolvedSymbol: out.resolvedSymbol, currency: out.currency, range: out.range, points: [] })
        return
      }
      res.json(out)
    } catch (err) {
      res.status(500).json({ error: err?.message || 'Market chart request failed' })
    }
  })
}
