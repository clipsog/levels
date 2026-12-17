import test from 'node:test'
import assert from 'node:assert/strict'
import { buildNetWorthSeries } from '../src/banks.ts'

/* ---------- Donut slice math (pure) ---------- */

function angleFor(value, denom) {
  return (value / denom) * 360
}

function pct(value, denom) {
  return (value / denom) * 100
}

test('donut slices sort descending and angles sum to 360', () => {
  const slices = [
    { id: 'a', value: 100 },
    { id: 'b', value: 300 },
    { id: 'c', value: 600 },
  ]
  const sorted = [...slices].sort((x, y) => y.value - x.value)
  assert.deepEqual(sorted.map((s) => s.id), ['c', 'b', 'a'])

  const denom = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  assert.equal(denom, 1000)

  let cum = 0
  let totalAngle = 0
  for (const s of sorted) {
    const a = angleFor(Math.max(0, s.value), denom)
    totalAngle += a
  }
  assert.equal(Math.round(totalAngle), 360)

  const pcts = sorted.map((s) => pct(Math.max(0, s.value), denom))
  assert.deepEqual(pcts, [60, 30, 10])
  assert.equal(Math.round(pcts.reduce((a, b) => a + b, 0)), 100)
})

test('donut ignores non-positive values in denominator', () => {
  const slices = [
    { id: 'a', value: 200 },
    { id: 'b', value: -50 },
    { id: 'c', value: 0 },
  ]
  const denom = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  assert.equal(denom, 200)
  assert.equal(angleFor(slices[0].value, denom), 360)
})

/* ---------- buildNetWorthSeries: alignment / dedup / anchors ---------- */

function chartBody(points, meta = {}) {
  return {
    chart: {
      result: [
        {
          meta,
          timestamp: points.map((p) => p.t / 1000),
          indicators: { quote: [{ close: points.map((p) => p.price) }] },
        },
      ],
    },
  }
}

function okResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

const base = Date.UTC(2026, 0, 15) // 2026-01-15

test('buildNetWorthSeries: returns ascending, deduplicated points including the history anchor', async () => {
  const now = Date.now()
  const day = 86_400_000
  const anchorTs = now - day // yesterday, within range
  // Two holdings share timestamp anchorTs -> must appear once.
  const fetchImpl = (url) => {
    const u = String(url)
    if (u.includes('XEQT')) {
      return okResponse(
        chartBody([
          { t: anchorTs - day, close: 10 },
          { t: anchorTs, close: 12 },
          { t: anchorTs + day, close: 11 },
        ]),
      )
    }
    if (u.includes('VTI')) {
      return okResponse(
        chartBody([
          { t: anchorTs - day, close: 100 },
          { t: anchorTs, close: 102 },
          { t: anchorTs + 3 * day, close: 99 },
        ]),
      )
    }
    return okResponse({ chart: { result: [] } })
  }
  const origFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  try {
    const res = await buildNetWorthSeries({
      history: [{ at: new Date(anchorTs).toISOString(), netWorth: 5000 }],
      holdings: [
        { ticker: 'XEQT', qty: 10 },
        { ticker: 'VTI', qty: 5 },
      ],
      cash: 1000,
      debt: 200,
      range: '1Y',
    })
    assert.equal(res.ok, true)
    assert.equal(res.rangeLabel, 'past year')

    const ts = res.points.map((p) => p.t)
    // strictly ascending
    for (let i = 1; i < ts.length; i += 1) assert.ok(ts[i] > ts[i - 1], `not ascending at ${i}`)
    // deduplicated
    assert.equal([...new Set(ts)].length, ts.length)
    // includes the history anchor timestamp
    assert.ok(ts.includes(anchorTs), 'history anchor timestamp present')
    const anchor = res.points.find((p) => p.t === anchorTs)
    assert.equal(anchor.netWorth, 5000)
    // all finite
    assert.ok(res.points.every((p) => Number.isFinite(p.netWorth)))
    // last point is `now` (within a few ms)
    assert.ok(Date.now() - res.points[res.points.length - 1].t < 100)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('buildNetWorthSeries: falls back to history anchors when market data is unavailable', async () => {
  const now = Date.now()
  const origFetch = globalThis.fetch
  globalThis.fetch = async () => okResponse({ chart: { result: [] } })
  try {
    const res = await buildNetWorthSeries({
      history: [
        { at: new Date(now - 86_400_000).toISOString(), netWorth: 3000 },
        { at: new Date(now - 43_200_000).toISOString(), netWorth: 3500 },
      ],
      holdings: [],
      cash: 0,
      debt: 0,
      range: '1Y',
    })
    assert.equal(res.ok, true)
    assert.equal(res.points.length, 3)
    assert.equal(res.points[0].netWorth, 3000)
    assert.equal(res.points[1].netWorth, 3500)
    // last point is `now` with net worth 0 (no holdings, no cash, no debt)
    assert.equal(res.points[2].netWorth, 0)
    assert.ok(Math.abs(res.points[2].t - now) < 100)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('buildNetWorthSeries: range start filters out old points', async () => {
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes('XEQT')) {
      return okResponse(
        chartBody([
          { t: base - 365 * 86_400_000, close: 10 }, // old, should be filtered (range 1M)
          { t: base, close: 10 },
        ]),
      )
    }
    return okResponse({ chart: { result: [] } })
  }
  try {
    const res = await buildNetWorthSeries({
      history: [],
      holdings: [{ ticker: 'XEQT', qty: 1 }],
      cash: 0,
      debt: 0,
      range: '1M',
    })
    assert.ok(res.points.every((p) => p.t >= Date.now() - 31 * 86_400_000))
  } finally {
    globalThis.fetch = origFetch
  }
})
