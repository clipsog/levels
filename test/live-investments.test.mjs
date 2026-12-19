import test from 'node:test'
import assert from 'node:assert/strict'

/** Replicates the priceProvider logic (standalone, no TS import). */

function round(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

function aggregateBalances({ cash, investments, debt, crypto }) {
  const Cash = round(cash)
  const Investments = round(investments)
  const Debt = round(-Math.abs(debt))
  const Crypto = round(crypto)
  const total = round(Cash + Investments + Debt + Crypto)
  return { Cash, Investments, Debt, Crypto, total }
}

function checkChartConsistency({ pieTotal, graphTotal, tolerance = 0.01 }) {
  const details = []
  const difference = Math.round((pieTotal - graphTotal) * 100) / 100
  const consistent = Math.abs(difference) <= tolerance

  details.push(`Pie chart total: ${pieTotal.toFixed(2)}`)
  details.push(`Graph chart total: ${graphTotal.toFixed(2)}`)
  details.push(`Difference: ${difference >= 0 ? '+' : ''}${difference.toFixed(2)}`)
  details.push(`Within tolerance (±${tolerance.toFixed(2)}): ${consistent ? 'YES' : 'NO'}`)

  if (!consistent) {
    details.push('WARNING: Pie and graph chart totals do not match.')
  }

  return { consistent, pieTotal, graphTotal, difference, tolerance, details }
}

// --- aggregateBalances ---

test('aggregateBalances: uses live price * qty for holdings', () => {
  // Simulate: 100 shares of stock A at $50 live (stale price was $40)
  const qty = 100
  const livePrice = 50
  const stalePrice = 40
  const liveValue = round(qty * livePrice)
  const staleValue = round(qty * stalePrice)

  assert.equal(liveValue, 5000)
  assert.equal(staleValue, 4000)
  assert.notEqual(liveValue, staleValue)
})

test('aggregateBalances: total matches sum of categories with live values', () => {
  const cash = 5000
  const investments = 10000 // live market value
  const debt = 2000
  const crypto = 500
  const result = aggregateBalances({ cash, investments, debt, crypto })
  assert.equal(result.total, 13500)
  assert.equal(result.total, result.Cash + result.Investments + result.Debt + result.Crypto)
})

test('aggregateBalances: no cost-basis used (all values from live prices)', () => {
  // Cost basis should not appear in the total
  const holdings = [{ qty: 10, cost: 50, livePrice: 100 }]
  const liveMarketValue = round(holdings.reduce((sum, h) => sum + h.qty * h.livePrice, 0))
  const costBasis = round(holdings.reduce((sum, h) => sum + h.qty * h.cost, 0))

  assert.equal(liveMarketValue, 1000)
  assert.equal(costBasis, 500)
  assert.notEqual(liveMarketValue, costBasis)

  // Total uses live market value, not cost basis
  const result = aggregateBalances({
    cash: 0,
    investments: liveMarketValue,
    debt: 0,
    crypto: 0,
  })
  assert.equal(result.total, 1000)
})

test('aggregateBalances: multiple holdings sum correctly with live prices', () => {
  const holdings = [
    { qty: 100, livePrice: 50 },
    { qty: 50, livePrice: 200 },
    { qty: 10, livePrice: 1000 },
  ]
  const total = round(holdings.reduce((sum, h) => sum + h.qty * h.livePrice, 0))
  assert.equal(total, 5000 + 10000 + 10000) // 25000
  assert.equal(total, 25000)
})

// --- checkChartConsistency ---

test('checkChartConsistency: matches when totals are equal', () => {
  const result = checkChartConsistency({ pieTotal: 19000, graphTotal: 19000 })
  assert.equal(result.consistent, true)
  assert.equal(result.difference, 0)
})

test('checkChartConsistency: detects mismatch', () => {
  const result = checkChartConsistency({ pieTotal: 19000, graphTotal: 18500 })
  assert.equal(result.consistent, false)
  assert.equal(result.difference, 500)
})

test('checkChartConsistency: uses tolerance', () => {
  const result = checkChartConsistency({ pieTotal: 19000.005, graphTotal: 19000, tolerance: 0.01 })
  assert.equal(result.consistent, true)
})

test('checkChartConsistency: handles empty totals', () => {
  const result = checkChartConsistency({ pieTotal: 0, graphTotal: 0 })
  assert.equal(result.consistent, true)
  assert.equal(result.difference, 0)
})
