import test from 'node:test'
import assert from 'node:assert/strict'
import { selectLiveNetWorthHistory } from '../src/banks.ts'

const now = Date.now()
const day = 86_400_000

test('selectLiveNetWorthHistory: last point equals live net worth (cash + live inv − debt)', () => {
  const history = [
    { t: now - 2 * day, netWorth: 1000 },
    { t: now - day, netWorth: 1500 },
  ]
  const holdings = [{ ticker: 'XEQT', qty: 10 }]
  const quotes = new Map([['XEQT', { currentPrice: 50 }]])
  const cash = 2000
  const debt = 300

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // Last point should be the live net worth: 2000 + 10*50 - 300 = 2200
  const last = points[points.length - 1]
  assert.equal(last.t, now)
  assert.equal(last.netWorth, 2200)
})

test('selectLiveNetWorthHistory: preserves historical points strictly before now', () => {
  const history = [
    { t: now - 3 * day, netWorth: 1000 },
    { t: now - 2 * day, netWorth: 1500 },
    { t: now - day, netWorth: 2000 },
  ]
  const holdings = []
  const quotes = new Map()
  const cash = 0
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // All historical points should be preserved (they're all before now)
  assert.equal(points.length, 4) // 3 history + 1 live
  assert.equal(points[0].netWorth, 1000)
  assert.equal(points[1].netWorth, 1500)
  assert.equal(points[2].netWorth, 2000)
  // Last point is live: 0 + 0 - 0 = 0
  assert.equal(points[3].netWorth, 0)
})

test('selectLiveNetWorthHistory: drops historical points at or after now', () => {
  const history = [
    { t: now - day, netWorth: 1000 },
    { t: now, netWorth: 2000 }, // exactly now - should be replaced by live
    { t: now + day, netWorth: 3000 }, // after now - should be dropped
  ]
  const holdings = []
  const quotes = new Map()
  const cash = 500
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // Only the before-now history point + live point remain
  assert.equal(points.length, 2)
  assert.equal(points[0].t, now - day)
  assert.equal(points[0].netWorth, 1000)
  assert.equal(points[1].t, now)
  assert.equal(points[1].netWorth, 500) // live: 500 + 0 - 0 = 500
})

test('selectLiveNetWorthHistory: points are strictly ascending and deduplicated', () => {
  const history = [
    { t: now - 2 * day, netWorth: 1000 },
    { t: now - day, netWorth: 1500 },
  ]
  const holdings = [{ ticker: 'XEQT', qty: 1 }]
  const quotes = new Map([['XEQT', { currentPrice: 100 }]])
  const cash = 500
  const debt = 100

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  const ts = points.map((p) => p.t)
  for (let i = 1; i < ts.length; i += 1) {
    assert.ok(ts[i] > ts[i - 1], `not strictly ascending at index ${i}`)
  }
  // Live net worth: 500 + 1*100 - 100 = 500
  const last = points[points.length - 1]
  assert.equal(last.netWorth, 500)
})

test('selectLiveNetWorthHistory: empty history with no holdings returns single live point', () => {
  const history = []
  const holdings = []
  const quotes = new Map()
  const cash = 4200
  const debt = 200

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  assert.equal(points.length, 1)
  assert.equal(points[0].t, now)
  assert.equal(points[0].netWorth, 4000) // 4200 + 0 - 200 = 4000
})

test('selectLiveNetWorthHistory: multiple holdings summed for live value', () => {
  const history = []
  const holdings = [
    { ticker: 'XEQT', qty: 10 },
    { ticker: 'VTI', qty: 5 },
  ]
  const quotes = new Map([
    ['XEQT', { currentPrice: 30 }],
    ['VTI', { currentPrice: 200 }],
  ])
  const cash = 1000
  const debt = 500

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // Live: 1000 + 10*30 + 5*200 - 500 = 1000 + 300 + 1000 - 500 = 1800
  const last = points[points.length - 1]
  assert.equal(last.netWorth, 1800)
})

test('selectLiveNetWorthHistory: holdings with missing quote are skipped', () => {
  const history = []
  const holdings = [
    { ticker: 'XEQT', qty: 10 },
    { ticker: 'UNKNOWN', qty: 5 },
  ]
  const quotes = new Map([['XEQT', { currentPrice: 10 }]])
  const cash = 0
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // Live: 0 + 10*10 + 0 (UNKNOWN has no quote) - 0 = 100
  const last = points[points.length - 1]
  assert.equal(last.netWorth, 100)
})

test('selectLiveNetWorthHistory: zero or negative qty holdings contribute nothing', () => {
  const history = []
  const holdings = [
    { ticker: 'XEQT', qty: 0 },
    { ticker: 'VTI', qty: -5 },
    { ticker: '', qty: 10 },
  ]
  const quotes = new Map([
    ['XEQT', { currentPrice: 100 }],
    ['VTI', { currentPrice: 200 }],
  ])
  const cash = 1000
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  // Live: 1000 + 0 + 0 + 0 (empty ticker filtered) - 0 = 1000
  const last = points[points.length - 1]
  assert.equal(last.netWorth, 1000)
})

test('selectLiveNetWorthHistory: last point matches selectNetWorth-equivalent calculation', () => {
  // This confirms the chart's right-most point equals the live net-worth
  // computation (cash + live market value of holdings − debt), the same
  // value shown in the portfolio/pie chart when privacy is disabled.
  const history = [{ t: now - day, netWorth: 9999 }]
  const holdings = [{ ticker: 'XEQT', qty: 100 }]
  const quotes = new Map([['XEQT', { currentPrice: 15.5 }]])
  const cash = 5000
  const debt = 1000

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  const last = points[points.length - 1]
  // Live net worth: 5000 + 100 * 15.5 - 1000 = 5000 + 1550 - 1000 = 5550
  assert.equal(last.netWorth, 5550)
  assert.equal(last.t, now)
})
