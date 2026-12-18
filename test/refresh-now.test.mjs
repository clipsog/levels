import test from 'node:test'
import assert from 'node:assert/strict'
import { selectLiveNetWorthHistory } from '../src/banks.ts'

const now = Date.now()

test('selectLiveNetWorthHistory: recomputes live point with new prices after refresh', () => {
  const history = [{ t: now - 86_400_000, netWorth: 1000 }]
  const holdings = [{ ticker: 'XEQT', qty: 10 }]
  const cash = 2000
  const debt = 300

  const oldQuotes = new Map([['XEQT', { currentPrice: 30 }]])
  const oldPoints = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes: oldQuotes, now })
  assert.equal(oldPoints[oldPoints.length - 1].netWorth, 2000)

  const newQuotes = new Map([['XEQT', { currentPrice: 50 }]])
  const newPoints = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes: newQuotes, now })
  assert.equal(newPoints[newPoints.length - 1].netWorth, 2200)

  assert.equal(newPoints[0].netWorth, 1000)
  assert.equal(newPoints[0].t, now - 86_400_000)
})

test('selectLiveNetWorthHistory: last point is always the live value (now)', () => {
  const history = [
    { t: now - 2 * 86_400_000, netWorth: 500 },
    { t: now - 86_400_000, netWorth: 750 },
  ]
  const holdings = [{ ticker: 'XEQT', qty: 1 }]
  const quotes = new Map([['XEQT', { currentPrice: 100 }]])
  const cash = 1000
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  const last = points[points.length - 1]
  assert.equal(last.t, now)
  assert.equal(last.netWorth, 1100)
})

test('selectLiveNetWorthHistory: refresh with no quotes still produces valid live point', () => {
  const history = [{ t: now - 86_400_000, netWorth: 500 }]
  const holdings = [{ ticker: 'XEQT', qty: 10 }]
  const quotes = new Map()
  const cash = 1000
  const debt = 0

  const points = selectLiveNetWorthHistory({ history, holdings, cash, debt, quotes, now })

  const last = points[points.length - 1]
  assert.equal(last.t, now)
  assert.equal(last.netWorth, 1000)
})
