/**
 * Read-only bank data synced from the Finance connector (Plaid) by Grok Bot.
 * Loaded from GET /api/linked; the app never writes it. User choices about it
 * (duplicates, categories) live in `state.linkedPrefs`.
 */
import type { Account, CreditCard, InvestAccount, State } from './state'
import { round, today } from './format'

export type LinkedAccount = {
  id: string
  institution: string
  institutionId: string
  name: string
  class: 'cash' | 'liability' | 'investment' | string
  type: string
  subtype: string
  mask: string
  currency: string
  balance: number
  available: number | null
  limitEstimate: number | null
  apr: number | null
  nextPaymentDue: string | null
  minimumPayment: number | null
}
export type LinkedTx = {
  id: string
  accountId: string
  class: 'cash' | 'liability'
  date: string
  amount: number
  direction: string
  name: string
  merchant: string
  description: string
  pending: boolean
  category: { primary: string; detailed: string; confidence: string }
  /* Canonical model fields (scripts/bank-sync/model.mjs), present on local bank-sync data. */
  amountCents?: number
  currency?: string
  rawDescription?: string
  source?: string
  sourceTxId?: string | null
}
export type LinkedHolding = { id: string; accountId: string; ticker: string; name: string; type: string; qty: number; cost: number | null; price: number | null; value: number; currentPrice?: number; dailyReturnPct?: number }

/** A holding enriched with live quote data (current price + day-to-date return). */
export type HoldingWithQuote = LinkedHolding & {
  currentPrice: number
  dailyReturnPct: number
  logoUrl: string
}

/** Display mode for the holdings list. */
export type HoldingDisplayMode = 'value' | 'return'

/** Supported return timeframes. */
export type HoldingTimeframe = '1D' | '1W' | '1M' | 'YTD' | 'ALL'

/** Persisted UI preferences for the holdings view. */
export type HoldingViewPrefs = {
  mode: HoldingDisplayMode
  timeframe: HoldingTimeframe
}

export const DEFAULT_HOLDING_PREFS: HoldingViewPrefs = {
  mode: 'value',
  timeframe: '1D',
}

export function loadHoldingViewPrefs(): HoldingViewPrefs {
  try {
    const raw = localStorage.getItem('levelsHoldingViewPrefs')
    if (!raw) return DEFAULT_HOLDING_PREFS
    const parsed = JSON.parse(raw) as Partial<HoldingViewPrefs>
    return {
      mode: parsed.mode === 'return' ? 'return' : 'value',
      timeframe: ['1D', '1W', '1M', 'YTD', 'ALL'].includes(parsed.timeframe ?? '')
        ? (parsed.timeframe as HoldingTimeframe)
        : '1D',
    }
  } catch {
    return DEFAULT_HOLDING_PREFS
  }
}

export function saveHoldingViewPrefs(prefs: HoldingViewPrefs): void {
  try {
    localStorage.setItem('levelsHoldingViewPrefs', JSON.stringify(prefs))
  } catch {
    /* localStorage unavailable — prefs reset on reload */
  }
}

export type Linked = {
  version: 1
  syncedAt: string
  source: string
  windowFrom: string
  windowTo: string
  institutions: Array<{ id: string; institutionId: string; name: string; status: string; updatedAt: string }>
  accounts: LinkedAccount[]
  transactions: LinkedTx[]
  investmentTransactions: LinkedTx[]
  holdings: LinkedHolding[]
  history: Array<{ at: string; accounts: number; received: number; added: number; netWorth?: number; cash?: number; investments?: number; debt?: number }>
}

let linkedData: Linked | null = null
export function linked(): Linked | null {
  return linkedData
}
export async function loadLinked(): Promise<void> {
  try {
    const res = await fetch('/api/linked')
    if (res.ok) linkedData = ((await res.json()) as { linked: Linked | null }).linked
  } catch {
    linkedData = null
  }
}

export function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms)) return 'unknown'
  const min = Math.round(ms / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 36) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}

export const linkedOf = (cls: string) => (linkedData?.accounts ?? []).filter((a) => a.class === cls)
export const instShort = (name: string) => name.replace(/\s*-\s*Personal$/i, '')

/* ---------- manual ↔ linked duplicates ---------- */

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')

/** Best linked match for a manual account: same bank in the name, then closest balance, then account type. */
export function autoMatchAccount(a: Account): LinkedAccount | undefined {
  const cands = linkedOf('cash').filter((l) => words(a.name).includes(words(instShort(l.institution)).split(' ')[0]))
  if (!cands.length) return undefined
  const typeWord = /sav/i.test(a.name) ? 'savings' : /che|chq|check/i.test(a.name) ? 'checking' : ''
  const score = (l: LinkedAccount) => {
    const diff = Math.abs(l.balance - a.balance) / Math.max(1, Math.abs(a.balance))
    return (diff < 0.01 ? 0 : 10 + diff) + (typeWord && l.subtype === typeWord ? 0 : 1)
  }
  return [...cands].sort((x, y) => score(x) - score(y))[0]
}

/** Linked account a manual account duplicates, or undefined when it is counted on its own. */
export function duplicateOf(s: State, a: Account): LinkedAccount | undefined {
  if (!linkedData) return undefined
  const pref = s.linkedPrefs.dupOf[a.id]
  if (pref === 'none') return undefined
  if (pref) return linkedData.accounts.find((l) => l.id === pref)
  return autoMatchAccount(a)
}

/** A linked investment account from the same institution and of the same type (e.g. Wealthsimple TFSA). */
export function autoMatchInvestment(a: InvestAccount): LinkedAccount | undefined {
  const inst = words(a.institution || a.name).split(' ').filter(Boolean)[0] ?? ''
  if (!inst) return undefined
  const cands = linkedOf('investment').filter((l) => words(l.institution).includes(inst) || words(l.name).includes(inst))
  const sub = a.subtype.toLowerCase()
  return cands.find((l) => l.subtype.toLowerCase() === sub || words(l.name).includes(sub)) ?? (cands.length === 1 && !sub ? cands[0] : undefined)
}
export function investDuplicateOf(s: State, a: InvestAccount): LinkedAccount | undefined {
  if (!linkedData) return undefined
  const pref = s.linkedPrefs.dupOf[a.id]
  if (pref === 'none') return undefined
  if (pref) return linkedData.accounts.find((l) => l.id === pref)
  return autoMatchInvestment(a)
}

export function cardDuplicateOf(s: State, c: CreditCard): LinkedAccount | undefined {
  if (!linkedData) return undefined
  const pref = s.linkedPrefs.dupOf[c.id]
  if (pref === 'none') return undefined
  if (pref) return linkedData.accounts.find((l) => l.id === pref)
  const first = words(c.name).split(' ').filter(Boolean)[0] ?? ''
  return linkedOf('liability').find((l) => first && (words(l.name).includes(first) || words(l.institution).includes(first)))
}

/* ---------- categories ---------- */

export const TRANSFER = 'Transfer (not spending)'
export const INCOME = 'Income'
const PLAID_MAP: Record<string, string> = {
  FOOD_AND_DRINK: 'Food & drink',
  TRANSPORTATION: 'Transportation',
  TRAVEL: 'Travel',
  MEDICAL: 'Health',
  PERSONAL_CARE: 'Personal care',
  GENERAL_MERCHANDISE: 'Shopping',
  GENERAL_SERVICES: 'Services',
  ENTERTAINMENT: 'Entertainment',
  RENT_AND_UTILITIES: 'Bills & utilities',
  HOME_IMPROVEMENT: 'Home',
  BANK_FEES: 'Bank fees',
  LOAN_PAYMENTS: TRANSFER,
  TRANSFER_IN: TRANSFER,
  TRANSFER_OUT: TRANSFER,
  INCOME: INCOME,
  GOVERNMENT_AND_NON_PROFIT: 'Other',
}
export const DEFAULT_CATEGORIES = [...new Set(Object.values(PLAID_MAP))]

export const merchantKey = (t: LinkedTx) =>
  (t.merchant || t.name)
    .toLowerCase()
    .replace(/\d{3,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Category for a linked transaction: your override > your merchant rule > Plaid category (mapped onto your budget names). */
export function categoryOf(s: State, t: LinkedTx): string {
  const own = s.linkedPrefs.txCategory[t.id] ?? s.linkedPrefs.merchantCategory[merchantKey(t)]
  if (own) return own
  let c = PLAID_MAP[t.category.primary] ?? 'Other'
  if (t.category.primary === 'GENERAL_SERVICES' && /insurance/i.test(`${t.merchant} ${t.name} ${t.category.detailed}`)) c = 'Insurance'
  if (t.category.primary === 'TRANSPORTATION' && /GAS/i.test(t.category.detailed)) c = 'Gas'
  // Card payments seen from the bank side are transfers, not spending.
  if (/mastercard|visa|credit card/i.test(t.name) && t.class === 'cash' && t.amount < 0) c = TRANSFER
  const mine = s.budget.categories.find((b) => b.name.trim().toLowerCase() === c.toLowerCase())
  return mine ? mine.name : c
}

/** Money out that counts as spending (excludes transfers and refunds). Amount returned positive. */
export function spendingTx(s: State, month: string): Array<{ t: LinkedTx; cat: string; amount: number }> {
  return (linkedData?.transactions ?? [])
    .filter((t) => t.date.slice(0, 7) === month && t.amount < 0)
    .map((t) => ({ t, cat: categoryOf(s, t), amount: round(-t.amount) }))
    .filter((x) => x.cat !== TRANSFER && x.cat !== INCOME)
}

/** Manual spends that match a bank transaction (same amount, within 3 days), so they are not counted twice. */
export function manualDuplicates(s: State): Set<string> {
  const txs = (linkedData?.transactions ?? []).filter((t) => t.amount < 0)
  const dup = new Set<string>()
  const used = new Set<string>()
  for (const sp of s.budget.spends) {
    const hit = txs.find(
      (t) => !used.has(t.id) && Math.abs(-t.amount - sp.amount) < 0.01 && Math.abs(Date.parse(t.date) - Date.parse(sp.date)) <= 3 * 86_400_000,
    )
    if (hit) {
      used.add(hit.id)
      dup.add(sp.id)
    }
  }
  return dup
}

/* ---------- recurring detection ---------- */

export type Recurring = { key: string; label: string; type: 'income' | 'cost'; monthly: number; count: number; months: number; last: string; category: string }

/** Merchants seen in at least 2 of the last 3 full months; monthly = 3-month total / 3. */
export function recurring(s: State): Recurring[] {
  const txs = (linkedData?.transactions ?? []).filter((t) => !t.pending)
  const now = today()
  const [y, m] = now.split('-').map(Number)
  const start = new Date(Date.UTC(y, m - 4, 1)).toISOString().slice(0, 10)
  const end = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10)
  const groups = new Map<string, LinkedTx[]>()
  for (const t of txs) {
    if (t.date < start || t.date > end) continue
    const cat = categoryOf(s, t)
    if (cat === TRANSFER) continue
    const key = `${t.amount > 0 ? 'in' : 'out'}:${merchantKey(t)}`
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  const out: Recurring[] = []
  for (const [key, list] of groups) {
    const months = new Set(list.map((t) => t.date.slice(0, 7))).size
    if (months < 2) continue
    const total = list.reduce((a, t) => a + t.amount, 0)
    const t0 = list[0]
    out.push({
      key,
      label: t0.merchant || t0.name,
      type: total > 0 ? 'income' : 'cost',
      monthly: round(Math.abs(total) / 3),
      count: list.length,
      months,
      last: list.map((t) => t.date).sort().pop() ?? '',
      category: categoryOf(s, t0),
    })
  }
  return out.sort((a, b) => b.monthly - a.monthly)
}
