import test from 'node:test'
import assert from 'node:assert/strict'

function round(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

/* Replicated store selectors (pure logic, matches src/store.ts). */

function selectTotalRecurring(bills) {
  return round(bills.reduce((sum, b) => sum + b.amount, 0))
}

function selectTotalExpenses(expenses) {
  return round(expenses.reduce((sum, e) => sum + e.amount, 0))
}

function selectUpcomingBills(bills, days = 30) {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const cutoff = new Date(now.getTime() + days * 86_400_000)
  return bills
    .filter((b) => {
      const d = new Date(b.nextDue)
      return !isNaN(d.getTime()) && d >= now && d <= cutoff
    })
    .sort((a, b) => (a.nextDue < b.nextDue ? -1 : a.nextDue > b.nextDue ? 1 : 0))
}

function nextDueAfter(due, frequency) {
  const d = new Date(due + 'T12:00:00Z') // noon UTC to avoid timezone/date-edge issues
  switch (frequency) {
    case 'weekly': d.setUTCDate(d.getUTCDate() + 7); break
    case 'monthly': d.setUTCMonth(d.getUTCMonth() + 1); break
    case 'quarterly': d.setUTCMonth(d.getUTCMonth() + 3); break
    case 'yearly': d.setUTCFullYear(d.getUTCFullYear() + 1); break
  }
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function projectedCashFlow(cashflow, bills, expenses) {
  const income = round(
    cashflow.filter((l) => l.type === 'income' && l.counted).reduce((sum, l) => sum + l.amount, 0)
  )
  const costLines = round(
    cashflow.filter((l) => l.type === 'cost' && l.counted).reduce((sum, l) => sum + l.amount, 0)
  )
  const recurring = selectTotalRecurring(bills)
  const exps = selectTotalExpenses(expenses)
  const costs = round(costLines + recurring + exps)
  return { income, costs, net: round(income - costs), recurring, expenses: exps }
}

/* ---------------- Selectors ---------------- */

test('expenses: selectTotalRecurring sums bill amounts', () => {
  const bills = [
    { id: 'b1', name: 'Rent', amount: 1200, frequency: 'monthly', nextDue: '2026-01-05', paid: false, category: 'Housing', note: '' },
    { id: 'b2', name: 'Internet', amount: 85, frequency: 'monthly', nextDue: '2026-01-10', paid: false, category: 'Utilities', note: '' },
  ]
  assert.equal(selectTotalRecurring(bills), 1285)
})

test('expenses: selectTotalRecurring is 0 for empty bills', () => {
  assert.equal(selectTotalRecurring([]), 0)
})

test('expenses: selectTotalExpenses sums expense amounts', () => {
  const expenses = [
    { id: 'e1', name: 'Grocery', amount: 85, category: 'Food', date: '2026-01-02', note: '', paid: true },
    { id: 'e2', name: 'Gas', amount: 60, category: 'Transport', date: '2026-01-05', note: '', paid: true },
  ]
  assert.equal(selectTotalExpenses(expenses), 145)
})

test('expenses: selectTotalExpenses is 0 for empty expenses', () => {
  assert.equal(selectTotalExpenses([]), 0)
})

test('expenses: selectUpcomingBills filters by 30-day window', () => {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const future = new Date(now.getTime() + 5 * 86_400_000).toISOString().slice(0, 10)
  const far = new Date(now.getTime() + 60 * 86_400_000).toISOString().slice(0, 10)

  const bills = [
    { id: 'b1', name: 'Soon', amount: 100, frequency: 'monthly', nextDue: future, paid: false, category: 'Housing', note: '' },
    { id: 'b2', name: 'Late', amount: 200, frequency: 'monthly', nextDue: far, paid: false, category: 'Housing', note: '' },
  ]
  const upcoming = selectUpcomingBills(bills, 30)
  assert.equal(upcoming.length, 1)
  assert.equal(upcoming[0].name, 'Soon')
})

test('expenses: selectUpcomingBills sorts by nextDue ascending', () => {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const d1 = new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10)
  const d2 = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10)

  const bills = [
    { id: 'b1', name: 'Later', amount: 100, frequency: 'monthly', nextDue: d1, paid: false, category: 'H', note: '' },
    { id: 'b2', name: 'Earlier', amount: 200, frequency: 'monthly', nextDue: d2, paid: false, category: 'H', note: '' },
  ]
  const sorted = selectUpcomingBills(bills, 30)
  assert.equal(sorted[0].name, 'Earlier')
  assert.equal(sorted[1].name, 'Later')
})

/* ---------------- nextDue advancement ---------------- */

test('expenses: nextDueAfter advances monthly by one month', () => {
  assert.equal(nextDueAfter('2026-01-15', 'monthly'), '2026-02-15')
})

test('expenses: nextDueAfter advances weekly by one week', () => {
  assert.equal(nextDueAfter('2026-01-01', 'weekly'), '2026-01-08')
})

test('expenses: nextDueAfter advances yearly by one year', () => {
  assert.equal(nextDueAfter('2026-03-10', 'yearly'), '2027-03-10')
})

test('expenses: nextDueAfter advances quarterly by three months', () => {
  assert.equal(nextDueAfter('2026-02-15', 'quarterly'), '2026-05-15')
})

/* ---------------- Cashflow integration ---------------- */

test('cashflow: projectedCashFlow includes recurring bills and expenses as costs', () => {
  const cashflow = [
    { id: 'c1', name: 'Salary', type: 'income', amount: 5000, category: 'Income', counted: true, note: '' },
    { id: 'c2', name: 'Rent', type: 'cost', amount: 1200, category: 'Housing', counted: true, note: '' },
  ]
  const bills = [
    { id: 'b1', name: 'Internet', amount: 85, frequency: 'monthly', nextDue: '2026-01-10', paid: false, category: 'Utilities', note: '' },
  ]
  const expenses = [
    { id: 'e1', name: 'Grocery', amount: 60, category: 'Food', date: '2026-01-02', note: '', paid: true },
  ]

  const result = projectedCashFlow(cashflow, bills, expenses)
  assert.equal(result.income, 5000)
  assert.equal(result.recurring, 85)
  assert.equal(result.expenses, 60)
  assert.equal(result.costs, 1200 + 85 + 60) // cost line + recurring + expenses
  assert.equal(result.net, 5000 - (1200 + 85 + 60))
})

test('cashflow: projectedCashFlow with no data returns zeros', () => {
  const result = projectedCashFlow([], [], [])
  assert.equal(result.income, 0)
  assert.equal(result.costs, 0)
  assert.equal(result.net, 0)
  assert.equal(result.recurring, 0)
  assert.equal(result.expenses, 0)
})
