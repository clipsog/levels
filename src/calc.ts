import { lineCounts, pendingCadTotal } from './pending.ts'
import { round, today } from './format.ts'
import type { CreditCard, Holding, State } from './state'
import watchFile from './data/watchlist.json'
import { investDuplicateOf, cardDuplicateOf, duplicateOf, linkedOf, manualDuplicates, spendingTx, linked } from './linked.ts'
import { priceProvider } from './services/priceProvider.ts'

export type WatchName = {
  id: string
  order: number
  wave: string
  waveLabel: string
  company: string
  country: string
  ticker: string
  buyable: string
  role: string
  what: string
  thesis: string
  edge: string
  risk: string
  stage: string
  size: string
  riskLevel: string
  bucket: string
  irUrl: string
}
export const WATCH = (watchFile as unknown as { names: WatchName[] }).names
export const WAVE_LABEL: Record<string, string> = {
  ai: 'AI',
  energy: 'Energy & Power',
  autonomy: 'Autonomy',
  robotics: 'Robotics',
  biotech: 'Biotech × AI',
  space: 'Space',
  quantum: 'Quantum',
  hardware: 'Enabling hardware',
  minerals: 'Critical minerals',
}

export const sum = (xs: number[]) => round(xs.reduce((a, b) => a + b, 0))

/** Manual accounts that are not stand-ins for a linked account. */
export function countedManualAccounts(s: State) {
  return s.accounts.filter((a) => !duplicateOf(s, a))
}
export function linkedCash(): number {
  return sum(linkedOf('cash').map((a) => a.balance))
}
export function cash(s: State): number {
  return round(sum(countedManualAccounts(s).map((a) => a.balance)) + linkedCash())
}
export function cardOwing(card: CreditCard): number {
  return sum(card.charges.filter((c) => !c.paid).map((c) => c.amount))
}
const isCard = (subtype: string, type: string) => /credit/i.test(subtype) || type === 'credit'
export function linkedCards() {
  return linkedOf('liability').filter((a) => isCard(a.subtype, a.type))
}
export function linkedLoans() {
  return linkedOf('liability').filter((a) => !isCard(a.subtype, a.type))
}
/** Card balances: linked cards + manual cards that are not the same card as a linked one. */
export function cardsOwing(s: State): number {
  return round(sum(s.credit.cards.filter((c) => !cardDuplicateOf(s, c)).map(cardOwing)) + sum(linkedCards().map((a) => a.balance)))
}
export function debtTotal(s: State): number {
  return round(sum(s.debts.map((d) => d.balance)) + sum(linkedLoans().map((a) => a.balance)))
}
export function liabilities(s: State): number {
  return round(debtTotal(s) + cardsOwing(s))
}
export function income(s: State): number {
  return sum(s.cashflow.filter((l) => lineCounts(s, l) && l.type === 'income').map((l) => l.amount))
}
export function costs(s: State): number {
  return sum(s.cashflow.filter((l) => lineCounts(s, l) && l.type === 'cost').map((l) => l.amount))
}
export function value(h: Holding): number {
  return round(h.qty * h.price)
}
export function portfolio(s: State): { value: number; cost: number; pl: number; plPct: number } {
  const v = sum(s.investing.holdings.map(value))
  const c = sum(s.investing.holdings.map((h) => h.cost))
  return { value: v, cost: c, pl: round(v - c), plPct: c ? ((v - c) / c) * 100 : 0 }
}
/** Linked investment accounts (balance as reported by the bank). */
export function linkedInvestments(): number {
  return sum(linkedOf('investment').map((a) => a.balance))
}
/** Manual investment accounts that are not replaced by a linked one. */
export function countedInvestAccounts(s: State) {
  return s.investing.accounts.filter((a) => !investDuplicateOf(s, a))
}
export function manualInvestTotal(s: State): number {
  return sum(countedInvestAccounts(s).map((a) => a.balance))
}
export function investmentsTotal(s: State): number {
  const liveHoldingsValue = sum(
    s.investing.holdings.filter((h) => h.qty > 0).map((h) => h.qty * priceProvider.getLivePrice(h.ticker))
  )
  return round(liveHoldingsValue + linkedInvestments() + manualInvestTotal(s))
}
/** Net worth without pending income. */
export function netWorthCore(s: State): number {
  return round(cash(s) + investmentsTotal(s) - liabilities(s))
}
/** Net worth including pending income (Clipping) converted to CAD. */
export function netWorth(s: State): number {
  return round(netWorthCore(s) + pendingCadTotal(s))
}

export function monthKey(iso = today()): string {
  return iso.slice(0, 7)
}
export function budgetMonth(s: State, month = monthKey()) {
  const dups = manualDuplicates(s)
  const spends = s.budget.spends.filter((x) => x.date.slice(0, 7) === month)
  const counted = spends.filter((x) => !dups.has(x.id))
  const bank = spendingTx(s, month)
  const byCat = new Map<string, number>()
  for (const x of counted) byCat.set(x.category.trim().toLowerCase(), (byCat.get(x.category.trim().toLowerCase()) ?? 0) + x.amount)
  for (const x of bank) byCat.set(x.cat.trim().toLowerCase(), (byCat.get(x.cat.trim().toLowerCase()) ?? 0) + x.amount)
  const rows = s.budget.categories.map((c) => ({ ...c, spent: round(byCat.get(c.name.trim().toLowerCase()) ?? 0) }))
  const known = new Set(s.budget.categories.map((c) => c.name.trim().toLowerCase()))
  const unbudgeted = [...byCat.entries()]
    .filter(([k]) => !known.has(k))
    .map(([k, v]) => ({ name: bank.find((x) => x.cat.toLowerCase() === k)?.cat ?? (k || 'No category'), spent: round(v) }))
    .sort((a, b) => b.spent - a.spent)
  const other = sum(unbudgeted.map((u) => u.spent))
  const planned = sum(rows.map((r) => r.monthly))
  const spent = round(sum(counted.map((x) => x.amount)) + sum(bank.map((x) => x.amount)))
  return { rows, other, unbudgeted, planned, spent, spends, bank, dups, bankSpent: sum(bank.map((x) => x.amount)) }
}

export function symbols(ticker: string): string[] {
  return ticker
    .split('/')
    .map((p) => p.split('(')[0].trim().toUpperCase())
    .filter(Boolean)
}
export function baseSymbol(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]+:/, '')
    .replace(/[.:-](TO|V|TSX|TSXV|NE|CN|US|KS|HK|T|AX|AS)$/, '')
}
export function watchFor(ticker: string): WatchName | undefined {
  const t = baseSymbol(ticker)
  return WATCH.find((n) => symbols(n.ticker).includes(t))
}
export function heldTickers(s: State): Set<string> {
  return new Set(s.investing.holdings.filter((h) => h.qty > 0).map((h) => watchFor(h.ticker)?.id).filter((x): x is string => !!x))
}
/** Wave from the watchlist, else the sector typed on the holding. */
export function groupOf(h: Holding): string {
  const w = watchFor(h.ticker)
  return w ? (WAVE_LABEL[w.wave] ?? w.wave) : h.sector.trim() || 'Unassigned'
}

/** Sum all categories in a net-worth breakdown. Used by both the line graph
 * and the pie chart so they always display the same total. */
export function getNetWorthTotal(breakdown: Record<string, number>): number {
  return round(Object.values(breakdown).reduce((sum, v) => sum + v, 0))
}

/** Live net-worth breakdown by category. Cash, investments, debt and crypto
 * values are computed from the current state (manual + linked + bitcoin). */
export function selectNetWorthBreakdown(s: State): Record<string, number> {
  const l = linked()
  const cash = round(
    sum(countedManualAccounts(s).filter((a) => a.kind === 'chequing' || a.kind === 'savings').map((a) => a.balance)) +
      sum((l?.accounts.filter((a) => a.class === 'cash') ?? []).map((a) => a.balance))
  )
  const investments = round(
    portfolio(s).value +
      sum((l?.accounts.filter((a) => a.class === 'investment') ?? []).map((a) => a.balance)) +
      sum(countedInvestAccounts(s).map((a) => a.balance))
  )
  const debt = round(
    sum(s.debts.map((d) => d.balance)) +
      sum((l?.accounts.filter((a) => a.class === 'liability') ?? []).map((a) => a.balance)) +
      cardsOwing(s)
  )
  const crypto = round(s.bitcoin.wallets.reduce((sum, w) => sum + (w.snapshot?.balance.total ?? 0), 0))

  return { Cash: cash, Investments: investments, Debt: -debt, Crypto: crypto }
}

/** Manual + linked cash accounts (chequing/savings only). */
export function selectCashAccounts(s: State): Array<{ name: string; balance: number }> {
  const l = linked()
  const manual = countedManualAccounts(s)
    .filter((a) => a.kind === 'chequing' || a.kind === 'savings')
    .map((a) => ({ name: a.name, balance: a.balance }))
  const linkedAccts = (l?.accounts.filter((a) => a.class === 'cash') ?? []).map((a) => ({ name: a.name, balance: a.balance }))
  return [...manual, ...linkedAccts]
}

/** Manual + linked investment accounts. */
export function selectInvestmentAccounts(s: State): Array<{ name: string; balance: number }> {
  const l = linked()
  const manual = countedInvestAccounts(s).map((a) => ({ name: a.name, balance: a.balance }))
  const linkedAccts = (l?.accounts.filter((a) => a.class === 'investment') ?? []).map((a) => ({ name: a.name, balance: a.balance }))
  return [...manual, ...linkedAccts]
}

/** Manual debts + linked liability accounts. */
export function selectDebtAccounts(s: State): Array<{ name: string; balance: number }> {
  const l = linked()
  const manual = s.debts.map((d) => ({ name: d.name, balance: d.balance }))
  const linkedAccts = (l?.accounts.filter((a) => a.class === 'liability') ?? []).map((a) => ({ name: a.name, balance: a.balance }))
  return [...manual, ...linkedAccts]
}

/** Bitcoin wallets as crypto accounts. */
export function selectCryptoAccounts(s: State): Array<{ name: string; balance: number }> {
  return s.bitcoin.wallets.map((w) => ({
    name: w.name || 'Bitcoin wallet',
    balance: w.snapshot?.balance.total ?? 0,
  }))
}
