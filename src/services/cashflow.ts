import { s, selectTotalRecurring, selectTotalExpenses } from '@/store'

function round(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/** Projected monthly cash-flow: sums cash-flow cost/income lines plus the
 * total of recurring bills (treated as costs) and one-off expenses.
 * Returns { income, costs, net, recurring, expenses } where
 * net = income - costs. */
export function projectedCashFlow(): {
  income: number
  costs: number
  net: number
  recurring: number
  expenses: number
} {
  const state = s()
  const income = round(
    state.cashflow.filter((l) => l.type === 'income' && l.counted).reduce((sum, l) => sum + l.amount, 0)
  )
  const costLines = round(
    state.cashflow.filter((l) => l.type === 'cost' && l.counted).reduce((sum, l) => sum + l.amount, 0)
  )
  const recurring = selectTotalRecurring()
  const expenses = selectTotalExpenses()
  const costs = round(costLines + recurring + expenses)
  return { income, costs, net: round(income - costs), recurring, expenses }
}

/** Total of recurring bills (for dashboard widget display). */
export function upcomingBillsTotal(): number {
  return selectTotalRecurring()
}
