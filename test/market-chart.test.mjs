import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveSymbolCandidates,
  RANGE_CONFIG,
  fetchMarketChart,
} from '../server/market.mjs'

function chartBody(points, meta = {}) {
  return {
    chart: {
      result: [
        {
          meta,
          timestamp: points.map((p) => p.t / 1000),
          indicators: { quote: [{ close: points.map((p) => p.close) }] },
        },
      ],
    },
  }
}

function okResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

test('resolveSymbolCandidates: trims and uppercases', () => {
  assert.deepEqual(resolveSymbolCandidates(' xeqt ', { type: 'equity', currency: 'CAD' }), [
    'XEQT.TO',
    'XEQT.V',
    'XEQT',
  ])
})

test('resolveSymbolCandidates: rejects empty symbol', () => {
  assert.deepEqual(resolveSymbolCandidates('', { type: 'equity', currency: 'CAD' }), [])
  assert.deepEqual(resolveSymbolCandidates('   ', { type: 'equity', currency: 'CAD' }), [])
})

test('resolveSymbolCandidates: rejects invalid characters', () => {
  assert.deepEqual(resolveSymbolCandidates('BAD!SYM', { type: 'equity', currency: 'CAD' }), [])
  assert.deepEqual(resolveSymbolCandidates('A B', { type: 'equity', currency: 'CAD' }), [])
})

test('resolveSymbolCandidates: equity CAD appends .TO then .V then bare', () => {
  assert.deepEqual(resolveSymbolCandidates('XEQT', { type: 'equity', currency: 'CAD' }), [
    'XEQT.TO',
    'XEQT.V',
    'XEQT',
  ])
})

test('resolveSymbolCandidates: equity USD keeps bare symbol', () => {
  assert.deepEqual(resolveSymbolCandidates('AAPL', { type: 'equity', currency: 'USD' }), ['AAPL'])
})

test('resolveSymbolCandidates: equity CAD with existing dot keeps bare', () => {
  assert.deepEqual(resolveSymbolCandidates('XEQT.TO', { type: 'equity', currency: 'CAD' }), ['XEQT.TO'])
})

test('resolveSymbolCandidates: cryptocurrency appends -CAD then -USD then bare', () => {
  assert.deepEqual(resolveSymbolCandidates('BTC', { type: 'cryptocurrency', currency: 'CAD' }), [
    'BTC-CAD',
    'BTC-USD',
    'BTC',
  ])
})

test('resolveSymbolCandidates: cryptocurrency USD appends -USD then bare', () => {
  assert.deepEqual(resolveSymbolCandidates('BTC', { type: 'cryptocurrency', currency: 'USD' }), [
    'BTC-USD',
    'BTC',
  ])
})

test('resolveSymbolCandidates: cryptocurrency with existing dash keeps bare', () => {
  assert.deepEqual(resolveSymbolCandidates('BTC-USD', { type: 'cryptocurrency', currency: 'CAD' }), ['BTC-USD'])
})

test('RANGE_CONFIG: all ranges present with expected shape', () => {
  for (const range of ['1D', '1W', '1M', '3M', '6M', 'YTD', '1Y', '5Y', '10Y']) {
    const cfg = RANGE_CONFIG[range]
    assert.ok(cfg, `missing range ${range}`)
    assert.equal(typeof cfg.range, 'string')
    assert.equal(typeof cfg.interval, 'string')
    assert.equal(typeof cfg.label, 'string')
    assert.equal(typeof cfg.ttlMs, 'number')
    assert.ok(cfg.ttlMs > 0)
  }
})

test('RANGE_CONFIG: 1D uses 1d range / 5m interval / 60s ttl', () => {
  assert.deepEqual(RANGE_CONFIG['1D'], {
    range: '1d',
    interval: '5m',
    label: 'today',
    ttlMs: 60_000,
  })
})

test('RANGE_CONFIG: 10Y uses 10y range / 1mo interval', () => {
  assert.deepEqual(RANGE_CONFIG['10Y'], {
    range: '10y',
    interval: '1mo',
    label: 'past 10 years',
    ttlMs: 1_800_000,
  })
})

test('fetchMarketChart: normalizes points and returns shape', async () => {
  const now = Date.now()
  const fetchImpl = async (_url, opts) => {
    assert.equal(opts.headers['User-Agent'], 'Levels/1.0 (https://levels.local; market chart) Mozilla/5.0')
    return okResponse(chartBody([{ t: now, close: 10 }, { t: now + 86_400_000, close: 12 }]))
  }
  const out = await fetchMarketChart({ symbol: 'XEQT', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out.ok, true)
  assert.equal(out.symbol, 'XEQT')
  assert.equal(out.resolvedSymbol, 'XEQT.TO')
  assert.equal(out.currency, 'CAD')
  assert.equal(out.range, '1Y')
  assert.equal(out.rangeLabel, 'past year')
  assert.equal(out.points.length, 2)
  assert.equal(out.points[0].t, now)
  assert.equal(out.points[0].price, 10)
  assert.equal(out.points[1].t, now + 86_400_000)
  assert.equal(out.points[1].price, 12)
  assert.equal(out.marketState, 'REGULAR')
})

test('fetchMarketChart: tries candidates in order until valid points', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url.includes('XEQT.V')) {
      return okResponse(chartBody([{ t: Date.now(), close: 5 }]))
    }
    return okResponse({ chart: { result: [] } })
  }
  const out = await fetchMarketChart({ symbol: 'XEQT', range: '1M', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out.ok, true)
  assert.equal(out.resolvedSymbol, 'XEQT.V')
  assert.equal(calls.length, 2)
})

test('fetchMarketChart: all candidates fail returns error', async () => {
  const fetchImpl = async () => okResponse({ chart: { result: [] } })
  const out = await fetchMarketChart({ symbol: 'NOPE', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out.ok, false)
  assert.equal(out.points.length, 0)
  assert.ok(out.error)
})

test('fetchMarketChart: invalid symbol returns error without network', async () => {
  const fetchImpl = async () => {
    throw new Error('should not be called')
  }
  const out = await fetchMarketChart({ symbol: 'BAD!SYM', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out.ok, false)
  assert.equal(out.error, 'Invalid symbol')
})

test('fetchMarketChart: caches within ttl and reuses', async () => {
  const now = Date.now()
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(chartBody([{ t: now, close: 7 }]))
  }
  const out1 = await fetchMarketChart({ symbol: 'VTI', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  const out2 = await fetchMarketChart({ symbol: 'VTI', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out1.ok, true)
  assert.equal(out2.ok, true)
  assert.equal(calls, 1)
})

test('fetchMarketChart: different ranges are separate cache entries', async () => {
  const now = Date.now()
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return okResponse(chartBody([{ t: now, close: 7 }]))
  }
  await fetchMarketChart({ symbol: 'VOO', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  await fetchMarketChart({ symbol: 'VOO', range: '5Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(calls, 2)
})

test('fetchMarketChart: drops null/NaN/non-positive close points', async () => {
  const now = Date.now()
  const fetchImpl = async () =>
    okResponse(
      chartBody(
        [
          { t: now, close: null },
          { t: now + 86_400_000, close: NaN },
          { t: now + 172_800_000, close: -3 },
          { t: now + 259_200_000, close: 9 },
        ],
        { previousClose: 8 },
      ),
    )
  const out = await fetchMarketChart({ symbol: 'VWO', range: '1Y', type: 'equity', currency: 'CAD', fetchImpl })
  assert.equal(out.ok, true)
  assert.equal(out.points.length, 1)
  assert.equal(out.points[0].price, 9)
})
