import test from 'node:test'
import assert from 'node:assert/strict'

/** getNetWorthTotal: sums all categories in a net-worth breakdown. */
function getNetWorthTotal(breakdown) {
  return Math.round(Object.values(breakdown).reduce((sum, v) => sum + v, 0) * 100) / 100
}

/** selectNetWorthBreakdown: builds breakdown from state. */
function selectNetWorthBreakdown(s) {
  const cash = s.accounts
    .filter((a) => a.kind === 'chequing' || a.kind === 'savings')
    .reduce((sum, a) => sum + a.balance, 0)
  const investments = s.investing.accounts.reduce((sum, a) => sum + a.balance, 0)
  const debt = s.debts.reduce((sum, d) => sum + d.balance, 0)
  const crypto = s.bitcoin.wallets.reduce((sum, w) => sum + (w.snapshot?.balance.total ?? 0), 0)
  return { Cash: cash, Investments: investments, Debt: -debt, Crypto: crypto }
}

function emptyState() {
  return {
    accounts: [],
    investing: { accounts: [] },
    debts: [],
    bitcoin: { wallets: [] },
  }
}

test('getNetWorthTotal: sums all categories', () => {
  const breakdown = { Cash: 5000, Investments: 15000, Debt: -3000, Crypto: 2000 }
  assert.equal(getNetWorthTotal(breakdown), 19000)
})

test('getNetWorthTotal: returns 0 for empty breakdown', () => {
  assert.equal(getNetWorthTotal({}), 0)
})

test('getNetWorthTotal: handles negative debt', () => {
  const breakdown = { Cash: 10000, Debt: -4000 }
  assert.equal(getNetWorthTotal(breakdown), 6000)
})

test('selectNetWorthBreakdown: empty state returns zeros', () => {
  const s = emptyState()
  const breakdown = selectNetWorthBreakdown(s)
  assert.equal(breakdown.Cash, 0)
  assert.equal(breakdown.Investments, 0)
  assert.equal(Object.is(breakdown.Debt, 0) || Object.is(breakdown.Debt, -0), true)
  assert.equal(breakdown.Crypto, 0)
})

test('selectNetWorthBreakdown: total matches sum of categories', () => {
  const s = emptyState()
  s.accounts.push({ kind: 'chequing', balance: 5000 })
  s.investing.accounts.push({ balance: 15000 })
  s.debts.push({ balance: 3000 })
  s.bitcoin.wallets.push({ snapshot: { balance: { total: 2000 } } })

  const breakdown = selectNetWorthBreakdown(s)
  const total = getNetWorthTotal(breakdown)
  // Cash: 5000, Investments: 15000, Debt: -3000, Crypto: 2000 => 19000
  assert.equal(total, 19000)
})

test('selectNetWorthBreakdown: debt is negative in breakdown', () => {
  const s = emptyState()
  s.debts.push({ balance: 3000 })
  const breakdown = selectNetWorthBreakdown(s)
  assert.equal(breakdown.Debt, -3000)
})
