import test from 'node:test'
import assert from 'node:assert/strict'

function round(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

function aggregateBalances({
  cash,
  investments,
  debt,
  crypto,
}) {
  const Cash = round(cash)
  const Investments = round(investments)
  const Debt = round(-Math.abs(debt))
  const Crypto = round(crypto)
  const total = round(Cash + Investments + Debt + Crypto)
  return { Cash, Investments, Debt, Crypto, total }
}

test('aggregateBalances: sums four categories to total', () => {
  const result = aggregateBalances({
    cash: 1000,
    investments: 5000,
    debt: 2000,
    crypto: 1000,
  })
  assert.equal(result.Cash, 1000)
  assert.equal(result.Investments, 5000)
  assert.equal(result.Debt, -2000)
  assert.equal(result.Crypto, 1000)
  assert.equal(result.total, 5000)
})

test('aggregateBalances: debt is always negative', () => {
  const result = aggregateBalances({
    cash: 1000,
    investments: 0,
    debt: 500,
    crypto: 0,
  })
  assert.equal(result.Debt, -500)
  assert.equal(result.total, 500)
})

test('aggregateBalances: negative debt input still stored as negative', () => {
  const result = aggregateBalances({
    cash: 1000,
    investments: 0,
    debt: -300,
    crypto: 0,
  })
  assert.equal(result.Debt, -300)
  assert.equal(result.total, 700)
})

test('aggregateBalances: zero values produce zero total', () => {
  const result = aggregateBalances({
    cash: 0,
    investments: 0,
    debt: 0,
    crypto: 0,
  })
  assert.equal(result.total, 0)
})

test('aggregateBalances: rounds values to 2 decimals', () => {
  const result = aggregateBalances({
    cash: 1000.333,
    investments: 5000.666,
    debt: 2000.999,
    crypto: 1000.111,
  })
  assert.equal(result.Cash, 1000.33)
  assert.equal(result.Investments, 5000.67)
  assert.equal(result.Debt, -2001)
  assert.equal(result.Crypto, 1000.11)
})
