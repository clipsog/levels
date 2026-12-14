/**
 * USD→CAD rate for pending income. Free, no-key sources, fetched server-side and cached ~12 h.
 * 1) Bank of Canada Valet FXUSDCAD (daily average)  2) Frankfurter (ECB) as fallback.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_FILE = process.env.LEVELS_FX_CACHE || path.join(ROOT, 'data', 'fx-cache.json')
const TTL_MS = 12 * 60 * 60 * 1000

const SOURCES = [
  {
    name: 'Bank of Canada',
    url: 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1',
    parse: (j) => {
      const o = j?.observations?.[0]
      return { rate: Number(o?.FXUSDCAD?.v), date: o?.d }
    },
  },
  {
    name: 'Frankfurter (ECB)',
    url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=CAD',
    parse: (j) => ({ rate: Number(j?.rates?.CAD), date: j?.date }),
  },
]

let cache = null
try {
  if (existsSync(CACHE_FILE)) cache = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
} catch {
  cache = null
}

async function fetchRate() {
  for (const s of SOURCES) {
    try {
      const ctl = new AbortController()
      const t = setTimeout(() => ctl.abort(), 8000)
      const res = await fetch(s.url, { signal: ctl.signal, headers: { accept: 'application/json' } }).finally(() => clearTimeout(t))
      if (!res.ok) continue
      const { rate, date } = s.parse(await res.json())
      if (Number.isFinite(rate) && rate > 0.5 && rate < 3 && typeof date === 'string') return { pair: 'USDCAD', rate, date, source: s.name, fetchedAt: new Date().toISOString() }
    } catch {
      /* try the next source */
    }
  }
  return null
}

export async function usdCad(force = false) {
  const fresh = cache && Date.now() - Date.parse(cache.fetchedAt) < TTL_MS
  if (fresh && !force) return { ...cache, stale: false }
  const r = await fetchRate()
  if (r) {
    cache = r
    try {
      writeFileSync(CACHE_FILE, JSON.stringify(r))
    } catch {
      /* cache file is optional */
    }
    return { ...r, stale: false }
  }
  return cache ? { ...cache, stale: true } : null
}

export function registerFxRoutes(app) {
  app.get('/api/fx/usdcad', async (req, res) => {
    const r = await usdCad(req.query.refresh === '1')
    res.json(r ? { ok: true, ...r } : { ok: false, error: 'No rate available (offline?). Enter one manually.' })
  })
}
