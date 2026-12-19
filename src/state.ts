import { uid } from './format'
import { STATE_VERSION, emptyBitcoinState, migrateStateDocument, normalizeBitcoinState } from './bitcoin-state.mjs'
import type { BitcoinState } from './bitcoin-state.mjs'
/**
 * Levels data model (v6): personal finance + investing + watch-only Bitcoin.
 * Saved as one JSON document through the local API (PUT /api/state → Postgres)
 * with a browser copy in localStorage.
 */

export type { BitcoinState, BitcoinWallet, BitcoinSnapshot, Bip329Label, BitcoinNetwork, BitcoinBroadcast, BitcoinBroadcastOutput } from './bitcoin-state.mjs'

export const VERSION = STATE_VERSION

export type AccountKind = 'chequing' | 'savings' | 'investment' | 'other'
export type Account = { id: string; name: string; kind: AccountKind; balance: number }

export type FlowType = 'income' | 'cost'
/** A recurring monthly line. `counted: false` lines are shown but left out of totals. */
export type FlowLine = { id: string; name: string; type: FlowType; amount: number; category: string; counted: boolean; note: string }

export type BudgetCategory = { id: string; name: string; monthly: number }
export type Spend = { id: string; label: string; amount: number; date: string; category: string }

export type Debt = { id: string; name: string; balance: number }

export type CardCharge = { id: string; label: string; amount: number; date: string; paid: boolean; paymentId: string | null }
export type CardPayment = { id: string; date: string; amount: number; chargeIds: string[]; note: string }
export type CreditCard = {
  id: string
  name: string
  limit: number | null
  statementStart: string
  statementEnd: string
  dueDate: string
  charges: CardCharge[]
  payments: CardPayment[]
}
export type ScorePoint = { date: string; score: number }

export type Holding = {
  id: string
  ticker: string
  name: string
  account: string
  qty: number
  cost: number
  /** Latest price per share, entered by hand for now. */
  price: number
  sector: string
  source: 'manual' | 'wealthsimple'
  updatedAt: string
}
export type WatchStatus = 'watching' | 'researching' | 'owned' | 'exited' | 'passed'
export type WatchTrack = { status?: WatchStatus; notes?: string; earningsDate?: string }
export type EarningsEntry = {
  id: string
  date: string
  ticker: string
  quarter: string
  expectation: string
  result: string
  call: 'hit' | 'miss' | ''
  lesson: string
}


export type Currency = 'USD' | 'CAD'
/** A whole investment account entered by hand (e.g. Wealthsimple TFSA until it is linked). */
export type InvestAccount = {
  id: string
  name: string
  institution: string
  /** tfsa, rrsp, fhsa, non-registered, other */
  subtype: string
  balance: number
  /** YYYY-MM-DD the balance is from. */
  asOf: string
  updates: Array<{ at: string; amount: number }>
}
export type PendingUpdate = { at: string; amount: number }
export type PendingItem = {
  id: string
  name: string
  currency: Currency
  /** Current earned amount not yet paid out, in `currency`. Counts in net worth (converted to CAD). */
  amount: number
  updates: PendingUpdate[]
  /** Cash-flow line this replaces (e.g. the old monthly Clipping line). */
  lineId: string | null
  /** Keep counting that line in monthly cash flow too (default off: no double counting). */
  countLine: boolean
}
export type Pending = { items: PendingItem[]; fxOverride: number | null }

export type BillFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export type RecurringBill = {
  id: string
  name: string
  amount: number
  frequency: BillFrequency
  nextDue: string   // YYYY-MM-DD
  paid: boolean
  category: string
  note: string
}

export type Expense = {
  id: string
  name: string
  amount: number
  category: string
  date: string    // YYYY-MM-DD
  note: string
  paid: boolean
}

export type State = {
  version: typeof VERSION
  accounts: Account[]
  cashflow: FlowLine[]
  budget: { categories: BudgetCategory[]; spends: Spend[] }
  debts: Debt[]
  credit: { score: number | null; history: ScorePoint[]; cards: CreditCard[] }
  investing: { holdings: Holding[]; watch: Record<string, WatchTrack>; earnings: EarningsEntry[]; accounts: InvestAccount[] }
  recurringBills: RecurringBill[]
  expenses: Expense[]
  migratedFrom?: { version: number; at: string; notes: string[] }
  /** Your choices about linked bank data. The bank data itself is stored separately (GET /api/linked). */
  /** Money earned but not paid out yet (Clipping first). */
  pending: Pending
  /** Watch-only Bitcoin wallets. Descriptors, sync state and labels live only in this encrypted vault. */
  bitcoin: BitcoinState
  linkedPrefs: {
    /** manual account/card id → linked account id it duplicates, or 'none' to count it separately. */
    dupOf: Record<string, string>
    /** linked transaction id → category you picked. */
    txCategory: Record<string, string>
    /** merchant → category rule ("apply to all from this merchant"). */
    merchantCategory: Record<string, string>
    /** recurring suggestions you dismissed. */
    dismissed: string[]
  }
}

export function emptyState(): State {
  return {
    version: VERSION,
    accounts: [],
    cashflow: [],
    budget: { categories: [], spends: [] },
    debts: [],
    credit: { score: null, history: [], cards: [] },
    investing: { holdings: [], watch: {}, earnings: [], accounts: [] },
    recurringBills: [],
    expenses: [],
    linkedPrefs: { dupOf: {}, txCategory: {}, merchantCategory: {}, dismissed: [] },
    pending: { items: [], fxOverride: null },
    bitcoin: emptyBitcoinState(),
  }
}

export function isState(v: unknown): v is State {
  const s = v as Partial<State> | null
  const version = (s as { version?: unknown } | null)?.version
  return (
    !!s &&
    typeof s === 'object' &&
    (version === VERSION || version === 4 || version === 5) &&
    Array.isArray(s.accounts) &&
    Array.isArray(s.cashflow)
  )
}

/** Fill gaps in a saved document (v4, v5 or v6) without changing existing values; upgrades it to v6. */
export function normalize(s: State): State {
  migrateStateDocument(s)
  s.bitcoin ??= normalizeBitcoinState(s)
  s.accounts ??= []
  s.cashflow ??= []
  s.budget ??= { categories: [], spends: [] }
  s.budget.categories ??= []
  s.budget.spends ??= []
  s.debts ??= []
  s.credit ??= { score: null, history: [], cards: [] }
  s.credit.history ??= []
  s.credit.cards ??= []
  s.investing ??= { holdings: [], watch: {}, earnings: [], accounts: [] }
  s.investing.accounts ??= []
  s.investing.holdings ??= []
  s.investing.watch ??= {}
  s.investing.earnings ??= []
  s.recurringBills ??= []
  s.expenses ??= []
  s.linkedPrefs ??= { dupOf: {}, txCategory: {}, merchantCategory: {}, dismissed: [] }
  s.linkedPrefs.dupOf ??= {}
  s.linkedPrefs.txCategory ??= {}
  s.linkedPrefs.merchantCategory ??= {}
  s.linkedPrefs.dismissed ??= []
  if (!s.pending) {
    // First run: start a Clipping item tied to the existing "Clipping" income line (the line itself is not changed).
    const line = s.cashflow.find((l) => l.type === 'income' && /clipping/i.test(l.name))
    s.pending = {
      items: line ? [{ id: uid(), name: 'Clipping', currency: 'USD', amount: 0, updates: [], lineId: line.id, countLine: false }] : [],
      fxOverride: null,
    }
  }
  s.pending.items ??= []
  for (const it of s.pending.items as Array<PendingItem & { schedule?: unknown; paidThrough?: unknown }>) {
    // Payout dates were dropped: the money just lands in the bank and the amount is updated by hand.
    delete it.schedule
    delete it.paidThrough
    it.updates ??= []
  }
  const legacy = s.pending as Pending & { history?: unknown[] }
  if (Array.isArray(legacy.history) && !legacy.history.length) delete legacy.history
  s.pending.fxOverride ??= null
  return s
}

/* ---------------- migration from the old Levels (v3) ---------------- */

type OldMove = { id: string; name: string; kind: string; costs: number; brings: number; flippable?: boolean; flipValue?: number }
type OldState = {
  version: number
  score?: number | null
  cards?: Array<{
    id: string
    name: string
    periodStart?: string
    periodEnd?: string
    dueDate?: string
    expenses?: Array<{ id: string; label: string; amount: number; spentAt: string; paid: boolean; paymentId: string | null }>
    payments?: Array<{ id: string; paidAt: string; amount: number; expenseIds?: string[]; pointsGained?: number; scoreBefore?: number; scoreAfter?: number }>
  }>
  budgets?: Array<{ id: string; name: string; monthly: number }>
  budgetSpends?: Array<{ id: string; label: string; amount: number; spentAt: string; category: string }>
  accounts?: Array<{ id: string; name: string; kind: string; balance: number }>
  debts?: Array<{ id: string; name: string; balance: number }>
  engine?: {
    monthlyFlow?: number
    moves?: OldMove[]
    contrasts?: Array<{ id: string; name: string; costs: number }>
    hustles?: Array<{ id: string; name: string; brings: number }>
  }
  guided?: {
    investing?: {
      holdings?: Array<{ id: string; ticker: string; name: string; qty: number; cost: number; value: number; account: string; updatedAt?: string }>
      names?: Record<string, { status?: string; notes?: string; earningsDate?: string }>
      earnings?: Array<{ id: string; date: string; ticker: string; quarter: string; expectation: string; result: string; call: string; lesson: string }>
    }
  }
}

export function isLegacy(v: unknown): v is OldState {
  const s = v as OldState | null
  return !!s && typeof s === 'object' && s.version === 3 && Array.isArray(s.accounts)
}

const SEED_IDS = new Set(['clothes', 'car', 'content', 'expenses', 'housing'])
const KIND_CATEGORY: Record<string, string> = {
  income: 'Income',
  content: 'Content',
  expenses: 'Monthly expenses',
  car: 'Car',
  clothes: 'Clothes',
  housing: 'Housing',
  travel: 'Travel',
}

const round = (n: number) => Math.round((Number(n) || 0) * 100) / 100

export function migrateLegacy(old: OldState, today: string, newId: () => string): State {
  const s = emptyState()
  const notes: string[] = []

  s.accounts = (old.accounts ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind === 'savings' ? 'savings' : a.kind === 'debit' ? 'chequing' : 'other',
    balance: round(a.balance),
  }))

  // Every engine line becomes a visible cash-flow line, including the old hidden default lines.
  for (const m of old.engine?.moves ?? []) {
    const hidden = SEED_IDS.has(m.id)
    const category = KIND_CATEGORY[m.kind] ?? 'Other'
    const note = hidden ? 'Was a hidden default line in the old app' : ''
    if (round(m.brings) !== 0) s.cashflow.push({ id: m.id, name: m.name, type: 'income', amount: round(m.brings), category, counted: true, note })
    if (round(m.costs) !== 0)
      s.cashflow.push({ id: round(m.brings) !== 0 ? `${m.id}-cost` : m.id, name: m.name, type: 'cost', amount: round(m.costs), category, counted: true, note })
    if (hidden && round(m.brings) === 0 && round(m.costs) === 0) notes.push(`Hidden default line "${m.name}" was $0 and was not carried over.`)
    if (m.flippable && round(m.flipValue ?? 0) !== 0) notes.push(`"${m.name}" had a resale value of ${round(m.flipValue ?? 0)}; it is not counted (kept in the backup).`)
  }
  const flow = round(old.engine?.monthlyFlow ?? 0)
  if (flow !== 0)
    s.cashflow.push({
      id: newId(),
      name: 'Other monthly flow (was hidden)',
      type: flow > 0 ? 'income' : 'cost',
      amount: Math.abs(flow),
      category: 'Other',
      counted: true,
      note: 'The old app added this amount to every month without showing it',
    })
  else notes.push('Hidden "monthlyFlow" was $0, so nothing was added.')
  for (const c of old.engine?.contrasts ?? []) {
    s.cashflow.push({ id: c.id, name: c.name, type: 'cost', amount: round(c.costs), category: 'What-if', counted: false, note: "From the old 'If you also had' list. Not counted until you switch it on" })
  }
  for (const h of old.engine?.hustles ?? []) {
    if (round(h.brings) !== 0)
      s.cashflow.push({ id: h.id, name: h.name, type: 'income', amount: round(h.brings), category: 'Possible income', counted: false, note: "From the old 'Possible income' list" })
    else notes.push(`"Possible income" idea "${h.name}" was $0 and was not carried over.`)
  }

  s.budget.categories = (old.budgets ?? []).map((b) => ({ id: b.id, name: b.name, monthly: round(b.monthly) }))
  s.budget.spends = (old.budgetSpends ?? []).map((x) => ({ id: x.id, label: x.label, amount: round(x.amount), date: x.spentAt, category: x.category ?? '' }))
  s.debts = (old.debts ?? []).map((d) => ({ id: d.id, name: d.name, balance: round(d.balance) }))

  s.credit.score = old.score ?? null
  for (const card of old.cards ?? []) {
    for (const p of card.payments ?? []) {
      if (p.scoreAfter != null && p.paidAt) s.credit.history.push({ date: p.paidAt, score: p.scoreAfter })
    }
    s.credit.cards.push({
      id: card.id,
      name: card.name,
      limit: null,
      statementStart: card.periodStart ?? '',
      statementEnd: card.periodEnd ?? '',
      dueDate: card.dueDate ?? '',
      charges: (card.expenses ?? []).map((e) => ({ id: e.id, label: e.label, amount: round(e.amount), date: e.spentAt, paid: !!e.paid, paymentId: e.paymentId ?? null })),
      payments: (card.payments ?? []).map((p) => ({
        id: p.id,
        date: p.paidAt,
        amount: round(p.amount),
        chargeIds: p.expenseIds ?? [],
        note: p.pointsGained ? `${p.pointsGained >= 0 ? '+' : ''}${p.pointsGained} pts` : '',
      })),
    })
  }
  s.credit.history.sort((a, b) => (a.date < b.date ? -1 : 1))

  const inv = old.guided?.investing
  if (inv) {
    s.investing.holdings = (inv.holdings ?? []).map((h) => ({
      id: h.id,
      ticker: h.ticker,
      name: h.name,
      account: h.account,
      qty: h.qty,
      cost: round(h.cost),
      price: h.qty ? round(h.value / h.qty) : 0,
      sector: '',
      source: 'manual',
      updatedAt: h.updatedAt ?? today,
    }))
    for (const [id, t] of Object.entries(inv.names ?? {})) {
      const status = t.status === 'dd-done' ? 'researching' : (t.status as WatchStatus | undefined)
      s.investing.watch[id] = { status, notes: t.notes ?? '', earningsDate: t.earningsDate ?? '' }
    }
    s.investing.earnings = (inv.earnings ?? []).map((e) => ({
      id: e.id,
      date: e.date,
      ticker: e.ticker,
      quarter: e.quarter,
      expectation: e.expectation,
      result: e.result,
      call: e.call === 'hit' || e.call === 'miss' ? e.call : '',
      lesson: e.lesson,
    }))
  }
  if (old.guided) notes.push('IB Roadmap / goal data was left out of the new app (kept in the backup).')
  notes.push('Savings target, deadline and the "Engine" plan were left out (kept in the backup).')

  s.migratedFrom = { version: 3, at: today, notes }
  return s
}
