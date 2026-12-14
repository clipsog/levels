/** Count a Levels state document per collection. Shared by migrate + verify. */
import { isEnvelope } from '../src/crypto.mjs'

export function countMain(s) {
  if (!s || typeof s !== 'object') return null
  return {
    version: s.version ?? null,
    accounts: s.accounts?.length ?? 0,
    cashflow: s.cashflow?.length ?? 0,
    budgetCategories: s.budget?.categories?.length ?? 0,
    budgetSpends: s.budget?.spends?.length ?? 0,
    debts: s.debts?.length ?? 0,
    creditCards: s.credit?.cards?.length ?? 0,
    cardCharges: (s.credit?.cards ?? []).reduce((n, c) => n + (c.charges?.length ?? 0), 0),
    cardPayments: (s.credit?.cards ?? []).reduce((n, c) => n + (c.payments?.length ?? 0), 0),
    holdings: s.investing?.holdings?.length ?? 0,
    investAccounts: s.investing?.accounts?.length ?? 0,
    earnings: s.investing?.earnings?.length ?? 0,
    pendingItems: s.pending?.items?.length ?? 0,
  }
}
export function countLinked(s) {
  if (!s || typeof s !== 'object') return null
  return {
    version: s.version ?? null,
    accounts: s.accounts?.length ?? 0,
    transactions: s.transactions?.length ?? 0,
    investmentTransactions: s.investmentTransactions?.length ?? 0,
    holdings: s.holdings?.length ?? 0,
    institutions: s.institutions?.length ?? 0,
    history: s.history?.length ?? 0,
    syncedAt: s.syncedAt ?? '',
    windowFrom: s.windowFrom ?? '',
    windowTo: s.windowTo ?? '',
  }
}
export function formatCounts(profile, state) {
  if (isEnvelope(state)) return `${profile}: ENCRYPTED v1 (counts unavailable without the passphrase)`
  if (String(profile).endsWith(':linked')) {
    const c = countLinked(state)
    return c
      ? `${profile}: v${c.version} accounts=${c.accounts} tx=${c.transactions} invTx=${c.investmentTransactions} holdings=${c.holdings} institutions=${c.institutions} history=${c.history} syncedAt=${c.syncedAt} window=${c.windowFrom}..${c.windowTo}`
      : `${profile}: INVALID`
  }
  const c = countMain(state)
  return c
    ? `${profile}: v${c.version} accounts=${c.accounts} cashflow=${c.cashflow} budgetCats=${c.budgetCategories} spends=${c.budgetSpends} debts=${c.debts} cards=${c.creditCards} charges=${c.cardCharges} payments=${c.cardPayments} holdings=${c.holdings} investAccts=${c.investAccounts} earnings=${c.earnings} pending=${c.pendingItems}`
    : `${profile}: INVALID`
}
