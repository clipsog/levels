import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeLinked, validateSync } from '../server/linked.mjs'
import {
  buildLinkedPayload,
  dedupeTransactions,
  DISCOVER_PATHS,
  extractBalance,
  fetchTransactions,
  gotoAccountPage,
  kohoCategory,
  listAccounts,
  normalizeKohoAccount,
  normalizeKohoTransaction,
  parseKohoAmount,
  parseKohoDate,
  parseKohoRowText,
  printBalanceProbe,
  readKohoBalance,
  readSavingsBalance,
  sumCardBalances,
  txId,
  withLastKnownBalances,
} from '../scripts/bank-sync/koho.mjs'

/** Hand-written anonymized fixture — no real data, no real account, no real amounts. */
const RAW_TXS = [
  { date: 'Dec 5, 2026', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false },
  { date: '2026-12-04', description: 'LOBLAWS', amountText: '-$86.20', pending: false },
  { date: 'Today', description: 'SHELL', amountText: '-$45.00', pending: true },
  { date: 'Yesterday', description: 'INTERAC E-TRANSFER - FRIEND', amountText: '-$50.00', pending: false },
  { date: 'Dec 1, 2026', description: 'PAYROLL ACME CORP', amountText: '+$1,850.00', pending: false },
  { date: 'Dec 5, 2026', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false },
]

/** Row texts as KOHO's web UI renders them (from the 2026-12-06 discover capture, anonymized). */
const ROW_TEXTS = [
  'Amazon Mktplace Pmts Seattle Wa\n4:44 PM • Nov 26 • Retail\n+$12.34',
  'Flowave Digital\n1:28 PM • Nov 20 • Bills and Services\n$45.00',
  'KOHO Save Interest\n8:07 PM • Nov 30 • Interest\n+$0.87',
  'E-Transfer From: Alex Martin\n12:32 PM • Nov 19 • Other\n+$50.00',
]

test('parseKohoAmount follows KOHO web UI signs: plain $ is money out, +$ is money in', () => {
  assert.equal(parseKohoAmount('-$12.34'), -12.34)
  assert.equal(parseKohoAmount('+$1,200.00'), 1200)
  assert.equal(parseKohoAmount('($5.00)'), -5)
  assert.equal(parseKohoAmount('−$3.50'), -3.5)
  assert.equal(parseKohoAmount('$12.34'), -12.34)
  assert.equal(parseKohoAmount('$0.00'), 0)
  assert.equal(parseKohoAmount('12.34'), null)
  assert.equal(parseKohoAmount('nonsense'), null)
})

test('parseKohoDate handles ISO, long form, month-day without a year, Today and Yesterday', () => {
  assert.equal(parseKohoDate('2026-12-05'), '2026-12-05')
  assert.equal(parseKohoDate('Dec 5, 2026'), '2026-12-05')
  assert.equal(parseKohoDate('December 5, 2026'), '2026-12-05')
  assert.equal(parseKohoDate('Nov 30', new Date('2026-12-06T12:00:00Z')), '2026-11-30')
  assert.equal(parseKohoDate('Dec 30', new Date('2027-01-05T12:00:00Z')), '2026-12-30')
  assert.equal(parseKohoDate('Today', new Date('2026-12-06T12:00:00Z')), '2026-12-06')
  assert.equal(parseKohoDate('Yesterday', new Date('2026-12-06T12:00:00Z')), '2026-12-05')
  assert.equal(parseKohoDate('soon'), null)
})

test('parseKohoRowText splits a real activity row into date, description, amount and KOHO category', () => {
  const r0 = parseKohoRowText(ROW_TEXTS[0])
  assert.equal(r0.date, 'Nov 26')
  assert.equal(r0.description, 'Amazon Mktplace Pmts Seattle Wa')
  assert.equal(r0.amountText, '+$12.34')
  assert.equal(r0.kohoCategory, 'Retail')
  assert.equal(r0.pending, false)
  const r1 = parseKohoRowText(ROW_TEXTS[1])
  assert.equal(r1.date, 'Nov 20')
  assert.equal(r1.description, 'Flowave Digital')
  assert.equal(r1.amountText, '$45.00')
  assert.equal(r1.kohoCategory, 'Bills and Services')
  const r2 = parseKohoRowText(ROW_TEXTS[2])
  assert.equal(r2.kohoCategory, 'Interest')
  assert.equal(parseKohoRowText('Just a name, no date or amount'), null)
  assert.equal(parseKohoRowText('Some Shop\n4:44 PM • Nov 26 • Retail'), null)
  assert.equal(parseKohoRowText('Pending Purchase\n4:44 PM • Nov 26 • Retail\n$9.99 Pending').pending, true)
})

test('normalizeKohoTransaction builds a LinkedTx with a stable id', () => {
  const tx = normalizeKohoTransaction(RAW_TXS[0], 'koho:spending')
  assert.equal(tx.accountId, 'koho:spending')
  assert.equal(tx.class, 'cash')
  assert.equal(tx.date, '2026-12-05')
  assert.equal(tx.amount, -4.75)
  assert.equal(tx.direction, 'debit')
  assert.equal(tx.name, 'TIM HORTONS #1234')
  assert.equal(tx.pending, false)
  assert.equal(tx.category.primary, 'FOOD_AND_DRINK')
  const again = normalizeKohoTransaction(RAW_TXS[0], 'koho:spending')
  assert.equal(again.id, tx.id)
  const otherAccount = normalizeKohoTransaction(RAW_TXS[0], 'koho:savings')
  assert.notEqual(otherAccount.id, tx.id)
})

test('normalizeKohoTransaction handles a parsed activity row end to end (no-year date, plain-$ spend)', () => {
  const row = parseKohoRowText(ROW_TEXTS[1])
  const tx = normalizeKohoTransaction(row, 'koho:spending')
  assert.equal(tx.date, '2026-11-20')
  assert.equal(tx.amount, -45)
  assert.equal(tx.direction, 'debit')
  assert.equal(tx.name, 'Flowave Digital')
  assert.equal(tx.category.primary, 'GENERAL_SERVICES')
  const refund = normalizeKohoTransaction(parseKohoRowText(ROW_TEXTS[0]), 'koho:spending')
  assert.equal(refund.amount, 12.34)
  assert.equal(refund.direction, 'credit')
  assert.equal(refund.category.primary, 'GENERAL_MERCHANDISE')
})

test('normalizeKohoTransaction skips rows with an unparseable date or amount', () => {
  assert.equal(normalizeKohoTransaction({ date: 'soon', description: 'X', amountText: '-$1.00' }, 'koho:spending'), null)
  assert.equal(normalizeKohoTransaction({ date: '2026-12-05', description: 'X', amountText: '1.00' }, 'koho:spending'), null)
})

test('kohoCategory maps keywords and KOHO labels, and falls back to UNKNOWN', () => {
  assert.equal(kohoCategory('SHELL', -45).primary, 'TRANSPORTATION')
  assert.equal(kohoCategory('SHELL', -45).detailed, 'GAS')
  assert.equal(kohoCategory('LOBLAWS', -86.2).primary, 'FOOD_AND_DRINK')
  assert.equal(kohoCategory('INTERAC E-TRANSFER', -50).primary, 'TRANSFER_OUT')
  assert.equal(kohoCategory('INTERAC E-TRANSFER', 50).primary, 'TRANSFER_IN')
  assert.equal(kohoCategory('PAYROLL ACME CORP', 1850).primary, 'INCOME')
  assert.equal(kohoCategory('Amazon Mktplace Pmts', -45, 'Retail').primary, 'GENERAL_MERCHANDISE')
  assert.equal(kohoCategory('Flowave Digital', -45, 'Bills and Services').primary, 'GENERAL_SERVICES')
  assert.equal(kohoCategory('KOHO Save Interest', 5, 'Interest').primary, 'INCOME')
  assert.equal(kohoCategory('E-Transfer From: X', -50, 'Other').primary, 'TRANSFER_OUT')
  assert.equal(kohoCategory('SOME RANDOM SHOP', -10).primary, 'UNKNOWN')
  assert.equal(kohoCategory('SOME RANDOM SHOP', -10, 'Other').primary, 'UNKNOWN')
})

test('extractBalance reads the amount after the label and never mistakes a transaction for the balance', () => {
  assert.equal(extractBalance('Spendable balance\n$1,234.56\nAdd money\nCards', 'Spendable balance'), 1234.56)
  assert.equal(extractBalance('Spendable balance\n$1,234.56\nAdd money\nCards\nLatest activity\nFlowave Digital\n$45.00', 'Spendable balance'), 1234.56)
  assert.equal(extractBalance('Spendable balance\n••••\nAdd money\nCards\nLatest activity\nFlowave Digital\n$45.00', 'Spendable balance'), null)
  assert.equal(extractBalance('Some other card\n$99.00', 'Spendable balance'), null)
  assert.equal(extractBalance('$99.00'), 99)
  assert.equal(extractBalance('Balance\n-$12.00', 'Balance'), -12)
  assert.equal(extractBalance('Balance\n($5.00)', 'Balance'), -5)
  assert.equal(extractBalance('No money here', 'Spendable balance'), null)
})

test('normalizeKohoAccount builds a LinkedAccount and keeps a configured id', () => {
  const a = normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56', mask: '…1234' }, 0)
  assert.equal(a.id, 'koho:spending')
  assert.equal(a.institution, 'Koho')
  assert.equal(a.class, 'cash')
  assert.equal(a.subtype, 'checking')
  assert.equal(a.balance, 1234.56)
  assert.equal(a.available, 1234.56)
  assert.equal(a.mask, '1234')
  assert.equal(a.currency, 'CAD')
  const s = normalizeKohoAccount({ name: 'Koho Savings', balanceText: '$500.00' }, 1)
  assert.equal(s.id, 'koho:koho-savings')
  assert.equal(s.subtype, 'savings')
  const numeric = normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balance: 1234.56 }, 2)
  assert.equal(numeric.balance, 1234.56)
  assert.equal(normalizeKohoAccount({ name: '', balanceText: '$1.00' }, 3), null)
  assert.equal(normalizeKohoAccount({ name: 'Koho Spending', balanceText: 'n/a' }, 4), null)
})

test('dedupeTransactions collapses identical rows and keeps the first', () => {
  const txs = RAW_TXS.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  assert.equal(txs.length, 6)
  const { list, removed } = dedupeTransactions(txs)
  assert.equal(list.length, 5)
  assert.equal(removed, 1)
  assert.equal(list.filter((t) => t.name === 'TIM HORTONS #1234' && t.date === '2026-12-05').length, 1)
})

test('buildLinkedPayload passes the real server validator', () => {
  const accounts = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56', mask: '1234' }, 0)]
  const txs = RAW_TXS.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  const { list } = dedupeTransactions(txs)
  const payload = buildLinkedPayload({ accounts, transactions: list, windowFrom: '2026-09-07', windowTo: '2026-12-06', syncedAt: '2026-12-06T12:00:00.000Z' })
  assert.equal(payload.format, 'levels-linked-v1')
  assert.equal(payload.institutions[0].name, 'Koho')
  assert.equal(validateSync(payload), null)
  assert.equal(validateSync({ ...payload, format: 'wrong' }), 'format must be "levels-linked-v1"')
  assert.equal(validateSync({ ...payload, transactions: [{ id: 'x', date: '2026-12-06' }] }), 'every transaction needs id, date and numeric amount')
})

test('txId is stable for the same input and changes with description', () => {
  const base = { date: '2026-12-05', amount: -4.75, description: 'TIM HORTONS #1234' }
  assert.equal(txId('koho:spending', base), txId('koho:spending', base))
  assert.notEqual(txId('koho:spending', base), txId('koho:spending', { ...base, description: 'STARBUCKS' }))
})

test('withLastKnownBalances carries a txOnly account forward and omits one with no previous balance', () => {
  const fresh = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balance: 100 }, 0)]
  const txOnly = [
    { id: 'koho:savings', name: 'Koho Savings', reason: 'no-balance-selector' },
    { id: 'koho:cover', name: 'Koho Cover', reason: 'balance-unreadable' },
  ]
  const stored = [
    { id: 'koho:savings', name: 'Koho Savings', balance: 250.5, mask: '9876' },
    { id: 'koho:spending', name: 'Koho Spending', balance: 90 },
  ]
  const { accounts, carried, omitted } = withLastKnownBalances(fresh, txOnly, stored)
  // Now all txOnly accounts are included: savings (carried from stored), cover (added with balance 0)
  assert.equal(accounts.length, 3)
  assert.equal(accounts.find((a) => a.id === 'koho:savings').balance, 250.5)
  assert.equal(accounts.find((a) => a.id === 'koho:savings').mask, '9876')
  assert.equal(accounts.find((a) => a.id === 'koho:cover').balance, 0)
  assert.deepEqual(carried, ['koho:savings'])
  // omitted now tracks accounts included with balance 0 (no stored balance)
  assert.deepEqual(omitted, ['koho:cover'])
  // A stored balance that is not a number is not carried.
  const { omitted: omitted2, accounts: accounts2 } = withLastKnownBalances([], [{ id: 'koho:savings', name: 'Koho Savings' }], [{ id: 'koho:savings', balance: 'n/a' }])
  assert.deepEqual(omitted2, ['koho:savings'])
  assert.equal(accounts2.length, 1)
  assert.equal(accounts2[0].balance, 0)
  // The carried accounts still pass the real server validator.
  const payload = buildLinkedPayload({ accounts, transactions: [], windowFrom: '2026-09-07', windowTo: '2026-12-06', syncedAt: '2026-12-06T12:00:00.000Z' })
  assert.equal(validateSync(payload), null)
})

test('withLastKnownBalances includes txOnly accounts even without stored balance (fix for missing accounts)', () => {
  // Simulates the Savings account which has no balance selector in koho-selectors.json
  const fresh = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balance: 100 }, 0)]
  const txOnly = [
    { id: 'koho:savings', name: 'Koho Savings', reason: 'no-balance-selector' },
    { id: 'koho:cover', name: 'Koho Cover', reason: 'balance-unreadable' },
  ]
  const stored = [
    { id: 'koho:spending', name: 'Koho Spending', balance: 90 },
  ]
  const { accounts, carried, omitted } = withLastKnownBalances(fresh, txOnly, stored)
  // Both txOnly accounts should now be included in the payload accounts
  assert.equal(accounts.length, 3)
  const spending = accounts.find((a) => a.id === 'koho:spending')
  const savings = accounts.find((a) => a.id === 'koho:savings')
  const cover = accounts.find((a) => a.id === 'koho:cover')
  assert.ok(spending)
  assert.ok(savings)
  assert.ok(cover)
  // Savings and Cover should have balance 0 (unknown) since no stored balance
  assert.equal(savings.balance, 0)
  assert.equal(cover.balance, 0)
  assert.deepEqual(carried, [])
  // omitted now tracks accounts included with balance 0 (no stored balance)
  assert.deepEqual(omitted, ['koho:savings', 'koho:cover'])
  // All accounts should pass the server validator
  const payload = buildLinkedPayload({ accounts, transactions: [], windowFrom: '2026-09-07', windowTo: '2026-12-06', syncedAt: '2026-12-06T12:00:00.000Z' })
  assert.equal(validateSync(payload), null)
})

test('printBalanceProbe shows the parent context that identifies each amount', () => {
  const lines = []
  const orig = console.log
  console.log = (...a) => lines.push(a.join(' '))
  try {
    printBalanceProbe([
      { url: '/transactions', amountContexts: [{ amount: { tag: 'div', cls: 'type-title-medium' }, parent: { tag: 'div', cls: 'flex flex-col', text: 'Spendable balance\n[amount]' }, siblings: [] }] },
      { url: '/savings', amountContexts: [] },
    ])
  } finally {
    console.log = orig
  }
  const out = lines.join('\n')
  assert.match(out, /BALANCE PROBE/)
  assert.match(out, /Spendable balance/)
  assert.match(out, /no standalone amounts found/)
  assert.doesNotMatch(out, /\$1/)
})

test('KOHO re-sync is idempotent and preserves user category overrides by stable id', () => {
  const accounts = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56' }, 0)]
  const rows = [
    parseKohoRowText('Flowave Digital\n1:28 PM • Nov 20 • Bills and Services\n$45.00'),
    parseKohoRowText('KOHO Save Interest\n8:07 PM • Nov 30 • Interest\n+$0.87'),
  ]
  const txs1 = rows.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  const payload1 = buildLinkedPayload({
    accounts,
    transactions: txs1,
    windowFrom: '2026-11-01',
    windowTo: '2026-12-06',
    syncedAt: '2026-12-06T12:00:00.000Z',
  })
  const first = mergeLinked(null, { ...payload1, scope: 'institution' })
  assert.equal(first.transactions.length, 2)

  // User sets a category override on the first transaction id inside their encrypted State.
  const txOverrides = { [txs1[0].id]: 'Subscriptions' }

  // Second sync returns the exact same transactions from KOHO.
  const txs2 = rows.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  const payload2 = buildLinkedPayload({
    accounts,
    transactions: txs2,
    windowFrom: '2026-11-01',
    windowTo: '2026-12-07',
    syncedAt: '2026-12-07T12:00:00.000Z',
  })
  const second = mergeLinked(first, { ...payload2, scope: 'institution' })
  assert.equal(second.transactions.length, 2)
  assert.equal(second.history.at(-1).added, 0)
  // The re-synced transaction keeps the identical id, so the override still resolves.
  const resynced = second.transactions.find((t) => t.name === 'Flowave Digital')
  assert.equal(txOverrides[resynced.id], 'Subscriptions')
})

test('KOHO duplicate detection: identical transactions on same day collapse into one', () => {
  const accounts = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56' }, 0)]
  const rawTxs = [
    { date: 'Dec 5, 2026', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false },
    { date: 'Dec 5, 2026', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false },
    { date: 'Dec 5, 2026', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false },
  ]
  const txs = rawTxs.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  assert.equal(txs.length, 3)
  const { list, removed } = dedupeTransactions(txs)
  assert.equal(list.length, 1)
  assert.equal(removed, 2)
  assert.equal(list[0].name, 'TIM HORTONS #1234')

  // The server merge is the second line of defence: the same transaction
  // arriving in two successive syncs must still be stored exactly once.
  const payload1 = buildLinkedPayload({ accounts, transactions: list, windowFrom: '2026-11-01', windowTo: '2026-12-05', syncedAt: '2026-12-05T12:00:00.000Z' })
  const first = mergeLinked(null, { ...payload1, scope: 'institution' })
  const payload2 = buildLinkedPayload({ accounts, transactions: list, windowFrom: '2026-11-01', windowTo: '2026-12-06', syncedAt: '2026-12-06T12:00:00.000Z' })
  const second = mergeLinked(first, { ...payload2, scope: 'institution' })
  assert.equal(second.transactions.length, 1)
  assert.equal(second.history.at(-1).added, 0)
})

test('KOHO pending to posted transition: pending transaction replaced by posted version on re-sync', () => {
  const accounts = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56' }, 0)]
  // First sync: transaction is pending
  const pendingRaw = { date: 'Dec 5, 2026', description: 'PENDING MERCHANT', amountText: '-$10.00', pending: true }
  const txPending = normalizeKohoTransaction(pendingRaw, 'koho:spending')
  assert.ok(txPending)
  assert.equal(txPending.pending, true)
  const payloadPending = buildLinkedPayload({
    accounts,
    transactions: [txPending],
    windowFrom: '2026-11-01',
    windowTo: '2026-12-05',
    syncedAt: '2026-12-05T12:00:00.000Z',
  })
  const first = mergeLinked(null, { ...payloadPending, scope: 'institution' })
  assert.equal(first.transactions.length, 1)
  assert.equal(first.transactions[0].pending, true)
  assert.equal(first.transactions[0].name, 'PENDING MERCHANT')

  // Second sync: same transaction but now posted (no longer pending)
  const postedRaw = { date: 'Dec 5, 2026', description: 'PENDING MERCHANT', amountText: '-$10.00', pending: false }
  const txPosted = normalizeKohoTransaction(postedRaw, 'koho:spending')
  assert.ok(txPosted)
  assert.equal(txPosted.pending, false)
  // The ID should be the same (stable dedup)
  assert.equal(txPosted.id, txPending.id)
  const payloadPosted = buildLinkedPayload({
    accounts,
    transactions: [txPosted],
    windowFrom: '2026-11-01',
    windowTo: '2026-12-06',
    syncedAt: '2026-12-06T12:00:00.000Z',
  })
  const second = mergeLinked(first, { ...payloadPosted, scope: 'institution' })
  // Should still have only 1 transaction (deduped by stable ID)
  assert.equal(second.transactions.length, 1)
  // The transaction should now be posted (pending: false)
  assert.equal(second.transactions[0].pending, false)
  assert.equal(second.transactions[0].name, 'PENDING MERCHANT')
  // History should show 0 added (replaced pending with posted)
  assert.equal(second.history.at(-1).added, 0)

  // A third sync re-sending the posted version keeps exactly one posted row.
  const payloadPostedAgain = buildLinkedPayload({
    accounts,
    transactions: [txPosted],
    windowFrom: '2026-11-01',
    windowTo: '2026-12-07',
    syncedAt: '2026-12-07T12:00:00.000Z',
  })
  const third = mergeLinked(second, { ...payloadPostedAgain, scope: 'institution' })
  assert.equal(third.transactions.length, 1)
  assert.equal(third.transactions[0].pending, false)
  assert.equal(third.history.at(-1).added, 0)
})

test('KOHO category overrides survive re-sync via stable transaction ID', () => {
  const accounts = [normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1,234.56' }, 0)]
  const rawTxs = [
    { date: 'Dec 5, 2026', description: 'MY CUSTOM MERCHANT', amountText: '-$25.00', pending: false },
    { date: 'Dec 4, 2026', description: 'ANOTHER SHOP', amountText: '-$15.00', pending: false },
  ]
  const txs1 = rawTxs.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  assert.equal(txs1.length, 2)

  // User sets category override on first transaction in their encrypted state
  const customCategory = 'Custom Category'
  const txOverrides = { [txs1[0].id]: customCategory }

  const payload1 = buildLinkedPayload({
    accounts,
    transactions: txs1,
    windowFrom: '2026-11-01',
    windowTo: '2026-12-05',
    syncedAt: '2026-12-05T12:00:00.000Z',
  })
  const first = mergeLinked(null, { ...payload1, scope: 'institution' })
  assert.equal(first.transactions.length, 2)

  // Re-sync with same transactions from KOHO
  const txs2 = rawTxs.map((r) => normalizeKohoTransaction(r, 'koho:spending')).filter(Boolean)
  // Verify IDs are stable
  assert.equal(txs2[0].id, txs1[0].id)
  assert.equal(txs2[1].id, txs1[1].id)

  const payload2 = buildLinkedPayload({
    accounts,
    transactions: txs2,
    windowFrom: '2026-11-01',
    windowTo: '2026-12-06',
    syncedAt: '2026-12-06T12:00:00.000Z',
  })
  const second = mergeLinked(first, { ...payload2, scope: 'institution' })
  assert.equal(second.transactions.length, 2)
  assert.equal(second.history.at(-1).added, 0)

  // Verify category override still resolves via stable ID
  const resyncedTx = second.transactions.find((t) => t.id === txs1[0].id)
  assert.ok(resyncedTx)
  assert.equal(txOverrides[resyncedTx.id], customCategory)

  // The other transaction should not have the override
  const otherTx = second.transactions.find((t) => t.id === txs1[1].id)
  assert.ok(otherTx)
  assert.equal(txOverrides[otherTx.id], undefined)
})

test('KOHO transactions with different accounts but same date/amount/description get different IDs', () => {
  const spendingTx = normalizeKohoTransaction({ date: 'Dec 5, 2026', description: 'SHARED MERCHANT', amountText: '-$10.00', pending: false }, 'koho:spending')
  const savingsTx = normalizeKohoTransaction({ date: 'Dec 5, 2026', description: 'SHARED MERCHANT', amountText: '-$10.00', pending: false }, 'koho:savings')
  assert.ok(spendingTx)
  assert.ok(savingsTx)
  assert.notEqual(spendingTx.id, savingsTx.id)
  assert.equal(spendingTx.accountId, 'koho:spending')
  assert.equal(savingsTx.accountId, 'koho:savings')
})

/* Savings balance: Vault + RoundUps cards, Interest earned ignored. */

const SAVINGS_CARDS_BOTH = {
  'Interest earned': 'Interest earned $3.21',
  Vault: 'Vault $500.00',
  RoundUps: 'RoundUps $27.50',
}

test('sumCardBalances sums Vault + RoundUps anchored to h2 titles and ignores Interest earned', () => {
  assert.equal(sumCardBalances(SAVINGS_CARDS_BOTH), 527.5)
  // Order in the object must not matter — the h2 title anchors each amount.
  assert.equal(sumCardBalances({ RoundUps: 'RoundUps $27.50', Vault: 'Vault $500.00', 'Interest earned': 'Interest earned $3.21' }), 527.5)
  // A $0 card is a real zero, not a missing card.
  assert.equal(sumCardBalances({ Vault: 'Vault $0.00', RoundUps: 'RoundUps $27.50' }), 27.5)
  // The amount belongs to the card named by its title, not the first $ on the page.
  assert.equal(sumCardBalances({ Vault: 'Interest earned $3.21 Vault $500.00', RoundUps: 'RoundUps $27.50' }), 527.5)
})

test('sumCardBalances returns null when a card is missing or hidden (masked) — never a partial sum', () => {
  // One card missing entirely.
  assert.equal(sumCardBalances({ Vault: 'Vault $500.00' }), null)
  assert.equal(sumCardBalances({ RoundUps: 'RoundUps $27.50' }), null)
  assert.equal(sumCardBalances({}), null)
  assert.equal(sumCardBalances(null), null)
  // Hidden balance: masked, no $ amount after the title.
  assert.equal(sumCardBalances({ Vault: 'Vault ••••', RoundUps: 'RoundUps $27.50' }), null)
  assert.equal(sumCardBalances({ Vault: 'Vault $500.00', RoundUps: 'RoundUps ••••••••' }), null)
  // Present but unreadable (no amount at all).
  assert.equal(sumCardBalances({ Vault: 'Vault', RoundUps: 'RoundUps $27.50' }), null)
})

test('sumCardBalances anchors within a card even when a description sentence sits between title and amount', () => {
  // Real /savings card texts from a redacted probe (amounts anonymized): the
  // description is ~50 chars, past extractBalance's tight 30-char window.
  const cards = {
    'Interest earned': "Interest earned You're earning 0.5% interest on your entire balance. $3.21",
    Vault: 'Vault Protect your savings by locking it away in your vault. $500.00',
    RoundUps: 'RoundUps Automatically round up your purchases and save the spare change. $27.50',
  }
  assert.equal(sumCardBalances(cards), 527.5)
  // Masked still fails: no $ anywhere in the card text.
  assert.equal(sumCardBalances({ ...cards, Vault: 'Vault Protect your savings by locking it away in your vault. ••••' }), null)
})

test('readSavingsBalance sums the cards and retries once after revealing a hidden balance', async () => {
  const entry = { id: 'koho:savings', name: 'Koho Savings', url: 'https://web.koho.ca/savings', balanceCards: { titles: ['Vault', 'RoundUps'] } }
  const makePage = (cards) => ({
    waitForSelector: async () => {},
    evaluate: async (_fn, _arg) => cards,
  })
  // Both cards visible.
  assert.equal((await readSavingsBalance(makePage(SAVINGS_CARDS_BOTH), entry)).balance, 527.5)
  // One card missing on the page -> null (carry-last-known handles it upstream).
  assert.equal((await readSavingsBalance(makePage({ Vault: 'Vault $500.00' }), entry)).balance, null)
  // Hidden (masked) -> null without a working reveal toggle.
  const hiddenPage = {
    waitForSelector: async () => {},
    evaluate: async (_fn, _arg) => ({ Vault: 'Vault ••••', RoundUps: 'RoundUps $27.50' }),
    locator: () => ({ count: async () => 0 }),
  }
  assert.equal((await readSavingsBalance(hiddenPage, entry)).balance, null)
})

test('listAccounts reads Savings from the Vault + RoundUps cards when no single balance selector is set', async () => {
  const selectors = {
    accounts: {
      pages: [
        { id: 'koho:savings', name: 'Koho Savings', url: 'https://web.koho.ca/savings', activityUrl: 'https://web.koho.ca/savings', balance: '', balanceAfter: '', balanceCards: { titles: ['Vault', 'RoundUps'] } },
      ],
    },
  }
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForSelector: async () => {},
    evaluate: async (_fn, _arg) => SAVINGS_CARDS_BOTH,
    locator: () => ({ count: async () => 0 }),
  }
  const { accounts, txOnly } = await listAccounts(page, selectors)
  assert.equal(txOnly.length, 0)
  const savings = accounts.find((a) => a.id === 'koho:savings')
  assert.ok(savings)
  assert.equal(savings.balance, 527.5)
  assert.equal(savings.subtype, 'savings')
})

test('listAccounts carries Savings transactions only (balance null) when a card is missing', async () => {
  const selectors = {
    accounts: {
      pages: [
        { id: 'koho:savings', name: 'Koho Savings', url: 'https://web.koho.ca/savings', activityUrl: 'https://web.koho.ca/savings', balance: '', balanceAfter: '', balanceCards: { titles: ['Vault', 'RoundUps'] } },
      ],
    },
  }
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForSelector: async () => {},
    evaluate: async (_fn, _arg) => ({ Vault: 'Vault $500.00' }), // RoundUps missing
    locator: () => ({ count: async () => 0 }),
  }
  const { accounts, txOnly } = await listAccounts(page, selectors)
  // Balance is null upstream, so the account becomes txOnly and the existing
  // carry-last-known-balance behaviour fills it in — never a partial sum.
  assert.equal(accounts.length, 0)
  assert.equal(txOnly.length, 1)
  assert.equal(txOnly[0].id, 'koho:savings')
  assert.equal(txOnly[0].reason, 'balance-unreadable')
  const { accounts: carriedAccounts, carried } = withLastKnownBalances(accounts, txOnly, [
    { id: 'koho:savings', name: 'Koho Savings', balance: 400, mask: '1111' },
  ])
  assert.deepEqual(carried, ['koho:savings'])
  assert.equal(carriedAccounts.find((a) => a.id === 'koho:savings').balance, 400)
})

/* Crypto: /crypto in the auto-discover/probe pages; koho:crypto investment account
   with an empty balance selector until a probe run fills it in. */

test('DISCOVER_PATHS includes /crypto for auto-discover and the balance probe', () => {
  assert.ok(DISCOVER_PATHS.includes('/transactions'))
  assert.ok(DISCOVER_PATHS.includes('/savings'))
  assert.ok(DISCOVER_PATHS.includes('/transactions/history'))
  assert.ok(DISCOVER_PATHS.includes('/crypto'))
})

test('normalizeKohoAccount builds Koho Crypto as an investment account', () => {
  // Explicit type/class/subtype from the selectors entry wins.
  const explicit = normalizeKohoAccount({ id: 'koho:crypto', name: 'Koho Crypto', balance: 123.45, type: 'investment', class: 'investment', subtype: 'crypto' }, 0)
  assert.equal(explicit.id, 'koho:crypto')
  assert.equal(explicit.class, 'investment')
  assert.equal(explicit.type, 'investment')
  assert.equal(explicit.subtype, 'crypto')
  assert.equal(explicit.balance, 123.45)
  // Name inference alone (no explicit type) also lands on investment/crypto.
  const inferred = normalizeKohoAccount({ id: 'koho:crypto', name: 'Koho Crypto', balanceText: '$123.45' }, 1)
  assert.equal(inferred.class, 'investment')
  assert.equal(inferred.type, 'investment')
  assert.equal(inferred.subtype, 'crypto')
  // Existing depository accounts are unchanged.
  const spending = normalizeKohoAccount({ id: 'koho:spending', name: 'Koho Spending', balanceText: '$1.00' }, 2)
  assert.equal(spending.class, 'cash')
  assert.equal(spending.type, 'depository')
  assert.equal(spending.subtype, 'checking')
})

test('withLastKnownBalances carries Koho Crypto forward as an investment account with balance 0 when never read', () => {
  const txOnly = [{ id: 'koho:crypto', name: 'Koho Crypto', reason: 'no-balance-selector', type: 'investment', class: 'investment', subtype: 'crypto' }]
  const { accounts, carried, omitted } = withLastKnownBalances([], txOnly, [])
  assert.equal(accounts.length, 1)
  const crypto = accounts.find((a) => a.id === 'koho:crypto')
  assert.equal(crypto.balance, 0)
  assert.equal(crypto.class, 'investment')
  assert.equal(crypto.type, 'investment')
  assert.equal(crypto.subtype, 'crypto')
  assert.deepEqual(carried, [])
  assert.deepEqual(omitted, ['koho:crypto'])
  // Carried from a stored investment balance, the kind is preserved.
  const again = withLastKnownBalances([], txOnly, [{ id: 'koho:crypto', name: 'Koho Crypto', balance: 42, mask: '', class: 'investment', type: 'investment', subtype: 'crypto' }])
  assert.equal(again.accounts.find((a) => a.id === 'koho:crypto').balance, 42)
  assert.equal(again.accounts.find((a) => a.id === 'koho:crypto').class, 'investment')
  assert.deepEqual(again.carried, ['koho:crypto'])
  // The crypto account passes the real server validator.
  const payload = buildLinkedPayload({ accounts, transactions: [], windowFrom: '2026-09-07', windowTo: '2026-12-06', syncedAt: '2026-12-06T12:00:00.000Z' })
  assert.equal(validateSync(payload), null)
})

test('readKohoBalance waits for the painted $ before reading, and anchors to the label', async () => {
  // Live-page shapes (amounts anonymized): the card paints after navigation, so
  // the read must wait for the label + a $ after it in the page text first.
  const calls = []
  const cardText = 'Spendable balance\n$1,234.56\nAdd money\nCards'
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForFunction: async (fn, label) => { calls.push(label) },
    locator: (sel) => ({
      first: () => ({ innerText: async () => cardText }),
    }),
    // The painted-poll evaluate gets the label arg; the scroll-nudge evaluate
    // gets none. Report painted (true) so the long wait is skipped.
    evaluate: async (fn, label) => (typeof label === 'string' ? true : ''),
  }
  const entry = { id: 'koho:spending', name: 'Koho Spending', url: 'https://web.koho.ca/transactions', balance: 'div.rounded-12.bg-surface-default:has-text("Spendable balance")', balanceAfter: 'Spendable balance' }
  const { balance } = await readKohoBalance(page, entry)
  assert.equal(balance, 1234.56)
  assert.deepEqual(calls, [])
})

test('readKohoBalance DOM fallback walks up from the label leaf to find the anchored amount', async () => {
  // The amount sits outside the label's direct parent: the parent contains the
  // label text only, an ancestor carries label + amount within the window.
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    locator: () => ({ first: () => ({ innerText: async () => 'Spendable balance' }) }),
    evaluate: async (fn, label) => {
      // Simulate the in-page walk over a tiny fake DOM, mirroring the real
      // deepest-match selection (the label holder is not a text leaf).
      const contains = (a, b) => {
        let n = b
        while (n) { if (n === a) return true; n = n.parentElement }
        return false
      }
      const grandparent = { textContent: 'Spendable balance $987.65 Add money', parentElement: null, children: [] }
      const parent = { textContent: 'Spendable balance', parentElement: grandparent, children: [{ textContent: '', parentElement: null }] }
      const leaf = { children: [{ textContent: '', parentElement: null }], textContent: 'Spendable balance', parentElement: parent, tagName: 'DIV' }
      const matches = [leaf, parent].filter((e) => (e.textContent || '').trim().toLowerCase() === label.toLowerCase())
      const leaves = matches.filter((e) => !matches.some((o) => o !== e && contains(e, o)))
      for (const lf of leaves) {
        let node = lf
        for (let depth = 0; node && depth < 8; depth++) {
          const text = (node.textContent ?? '').replace(/\s+/g, ' ')
          const i = text.toLowerCase().indexOf(label.toLowerCase())
          if (i >= 0 && /\$[\d,]+\.\d{2}/.test(text.slice(i + label.length, i + label.length + 30))) return text
          node = node.parentElement
        }
      }
      return parent.textContent
    },
  }
  const entry = { id: 'koho:spending', name: 'Koho Spending', url: 'https://web.koho.ca/transactions', balance: 'div.rounded-12.bg-surface-default:has-text("Spendable balance")', balanceAfter: 'Spendable balance' }
  const { balance } = await readKohoBalance(page, entry)
  assert.equal(balance, 987.65)
})

test('readKohoBalance DOM fallback skips a hidden first copy and uses the next label leaf', async () => {
  // KOHO renders the card twice; the FIRST label leaf is the hidden copy whose
  // ancestors never yield the anchored amount. The walk must try every leaf.
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    locator: () => ({ first: () => ({ innerText: async () => 'Crypto balance' }) }),
    evaluate: async (fn, label) => {
      const contains = (a, b) => {
        let n = b
        while (n) { if (n === a) return true; n = n.parentElement }
        return false
      }
      const hiddenGrandparent = { textContent: 'Crypto balance', parentElement: null }
      const hiddenParent = { textContent: 'Crypto balance', parentElement: hiddenGrandparent }
      const hiddenLeaf = { children: [{}], textContent: 'Crypto balance', parentElement: hiddenParent }
      const visibleGrandparent = { textContent: 'KOHO Crypto POWERED BY Crypto balance $42.00 7.814% all time', parentElement: null }
      const visibleParent = { textContent: 'Crypto balance $42.00', parentElement: visibleGrandparent }
      const visibleLeaf = { children: [{}], textContent: 'Crypto balance', parentElement: visibleParent }
      const all = [hiddenLeaf, hiddenParent, visibleLeaf, visibleParent]
      const matches = all.filter((e) => (e.textContent || '').trim().toLowerCase() === label.toLowerCase())
      const leaves = matches.filter((e) => !matches.some((o) => o !== e && contains(e, o)))
      for (const leaf of leaves) {
        let node = leaf
        for (let depth = 0; node && depth < 8; depth++) {
          const text = (node.textContent ?? '').replace(/\s+/g, ' ')
          const i = text.toLowerCase().indexOf(label.toLowerCase())
          if (i >= 0 && /\$[\d,]+\.\d{2}/.test(text.slice(i + label.length, i + label.length + 30))) return text
          node = node.parentElement
        }
      }
      return leaves[0].parentElement.textContent
    },
  }
  const entry = { id: 'koho:crypto', name: 'Koho Crypto', url: 'https://web.koho.ca/crypto', balance: 'div.w-full.flex-1:has-text("Crypto balance")', balanceAfter: 'Crypto balance' }
  const { balance } = await readKohoBalance(page, entry)
  assert.equal(balance, 42)
})

test('readKohoBalance body-text fallback anchors to the label when rendered and DOM reads miss', async () => {
  // Rendered card text lacks the amount (hidden balance copy), and the ancestor
  // walk yields nothing — but the flattened DOM text carries "label [amount]"
  // with the $ right after the label (as live diagnostics showed).
  const page = {
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    locator: () => ({ first: () => ({ innerText: async () => 'Spendable balance\nAdd money\nCards\nLatest activity' }) }),
    evaluate: async (fn, label) => {
      if (typeof label === 'string' && label === 'Spendable balance') return 'Spendable balance' // ancestor walk misses
      return 'Nav Spendable balance $1,234.56 Add money Cards Latest activity' // body text
    },
  }
  const entry = { id: 'koho:spending', name: 'Koho Spending', url: 'https://web.koho.ca/transactions', balance: 'div.rounded-12.bg-surface-default:has-text("Spendable balance")', balanceAfter: 'Spendable balance' }
  const { balance } = await readKohoBalance(page, entry)
  assert.equal(balance, 1234.56)
})

test('gotoAccountPage clicks the in-app nav link when navFrom/navLink are set; direct goto otherwise', async () => {
  const calls = []
  const page = {
    goto: async (url) => { calls.push(['goto', url]) },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    locator: (sel) => ({ first: () => ({ click: async () => { calls.push(['click', sel]) } }) }),
  }
  const entry = { id: 'koho:crypto', url: 'https://web.koho.ca/crypto', navFrom: 'https://web.koho.ca/transactions', navLink: 'a[href="/crypto"]' }
  await gotoAccountPage(page, entry)
  // Load a page that renders (/transactions) first, then click the in-app link —
  // a direct goto of /crypto mounts only the shell and never paints.
  assert.deepEqual(calls, [['goto', 'https://web.koho.ca/transactions'], ['click', 'a[href="/crypto"]']])
  // No nav fields: plain direct goto of entry.url.
  const direct = []
  const page2 = { goto: async (url) => { direct.push(url) }, waitForLoadState: async () => {}, waitForTimeout: async () => {} }
  await gotoAccountPage(page2, { url: 'https://web.koho.ca/transactions' })
  assert.deepEqual(direct, ['https://web.koho.ca/transactions'])
})

test('readKohoBalance reaches a nav-only page via the in-app link and reads the anchored balance', async () => {
  const calls = []
  const page = {
    goto: async (url) => { calls.push(['goto', url]) },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    evaluate: async (fn, label) => (typeof label === 'string' ? true : undefined),
    locator: (sel) => sel === 'a[href="/crypto"]'
      ? { first: () => ({ click: async () => { calls.push(['click', sel]) } }) }
      : { first: () => ({ innerText: async () => 'KOHO Crypto POWERED BY Crypto balance $42.00 7.814% all time' }) },
  }
  const entry = { id: 'koho:crypto', name: 'Koho Crypto', url: 'https://web.koho.ca/crypto', balance: 'div.w-full.flex-1:has-text("Crypto balance")', balanceAfter: 'Crypto balance', navFrom: 'https://web.koho.ca/transactions', navLink: 'a[href="/crypto"]' }
  const { balance } = await readKohoBalance(page, entry)
  assert.equal(balance, 42)
  assert.deepEqual(calls, [['goto', 'https://web.koho.ca/transactions'], ['click', 'a[href="/crypto"]']])
})

test('fetchTransactions reaches a nav-only account page through the in-app link too', async () => {
  const calls = []
  const rowSel = 'button.rounded-8.group'
  const page = {
    goto: async (url) => { calls.push(['goto', url]) },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    evaluate: async () => {},
    locator: (sel) => ({
      first: () => ({ click: async () => { calls.push(['click', sel]) }, waitFor: async () => {} }),
      count: async () => 0,
      nth: () => ({ innerText: async () => '' }),
    }),
  }
  const entry = { id: 'koho:crypto', url: 'https://web.koho.ca/crypto', activityUrl: 'https://web.koho.ca/crypto', navFrom: 'https://web.koho.ca/transactions', navLink: 'a[href="/crypto"]' }
  const out = await fetchTransactions(page, { transactions: { row: rowSel } }, { id: 'koho:crypto' }, entry.activityUrl, entry)
  assert.equal(out.transactions.length, 0)
  // Reached by nav, never a direct goto of /crypto.
  assert.deepEqual(calls, [['goto', 'https://web.koho.ca/transactions'], ['click', 'a[href="/crypto"]']])
})

test('readSavingsBalance waits for the cards to paint before collecting', async () => {
  const waited = []
  const page = {
    waitForSelector: async (sel, opts) => { waited.push([sel, opts?.state]) },
    evaluate: async () => SAVINGS_CARDS_BOTH,
    locator: () => ({ count: async () => 0 }),
  }
  const entry = { id: 'koho:savings', name: 'Koho Savings', url: 'https://web.koho.ca/savings', balanceCards: { titles: ['Vault', 'RoundUps'] } }
  const { balance } = await readSavingsBalance(page, entry)
  assert.equal(balance, 527.5)
  assert.deepEqual(waited, [['div.rounded-12.bg-surface-accent-primary-muted', 'visible']])
})

test('listAccounts treats Koho Crypto (empty balance selector) as tx-only, never guessing a selector', async () => {
  const selectors = {
    accounts: {
      pages: [
        { id: 'koho:crypto', name: 'Koho Crypto', url: 'https://web.koho.ca/crypto', activityUrl: 'https://web.koho.ca/crypto', balance: '', balanceAfter: '', type: 'investment', class: 'investment', subtype: 'crypto' },
      ],
    },
  }
  const page = {
    goto: async () => { throw new Error('must not navigate for a no-selector account') },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    waitForSelector: async () => {},
    evaluate: async () => ({}),
    locator: () => ({ count: async () => 0 }),
  }
  const { accounts, txOnly } = await listAccounts(page, selectors)
  assert.equal(accounts.length, 0)
  assert.equal(txOnly.length, 1)
  assert.equal(txOnly[0].id, 'koho:crypto')
  assert.equal(txOnly[0].reason, 'no-balance-selector')
  assert.equal(txOnly[0].type, 'investment')
})


