import { round } from '../format.ts'

export interface AggregateBalances {
  Cash: number
  Investments: number
  Debt: number   // stored as a negative value
  Crypto: number
  total: number
}

/** Aggregate net-worth balances into the four top-level categories used by
 * both the line graph and the pie chart. Debt is stored as a negative number
 * so the four values always sum to the total net worth.
 *
 * This is the single source of truth for both visualizations, ensuring the
 * pie-chart total and the graph-chart header always display identical sums. */
export function aggregateBalances({
  cash,
  investments,
  debt,
  crypto,
}: {
  cash: number
  investments: number
  debt: number
  crypto: number
}): AggregateBalances {
  const Cash = round(cash)
  const Investments = round(investments)
  const Debt = round(-Math.abs(debt))
  const Crypto = round(crypto)
  const total = round(Cash + Investments + Debt + Crypto)
  return { Cash, Investments, Debt, Crypto, total }
}
