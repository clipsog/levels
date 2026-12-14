import test from 'node:test'
import assert from 'node:assert/strict'
import { validateSync } from '../server/linked.mjs'
import { CANONICAL_FIELDS, canonicalTxId, categorize, cleanMerchant, dedupeById, fromCents, isCanonical, makeTransaction, toCents } from '../scripts/bank-sync/model.mjs'
import { buildLinkedPayload, normalizeKohoTransaction, parseKohoRowText, txId } from '../scripts/bank-sync/providers/koho.mjs'

/** Made-up data only. */
const BASE = { source: 'td', accountId: 'td:chequing-1234', date: '2026-12-01', amountCents: -1234, rawDescription: '  TIM HORTONS   #0042 ' }

test('toCents/fromCents round-trip without float drift', () => {
  assert.equal(toCents(12.34), 1234)
  assert.equal(toCents(-0.1 - 0.2), -30)
  assert.equal(toCents('1999.99'), 199999)
  assert.equal(toCents(0), 0)
  assert.equal(toCents('nope'), null)
  assert.equal(fromCents(-1234), -12.34)
  assert.equal(Object.is(fromCents(-0), 0), true)
})

test('makeTransaction fills every canonical field and the LinkedTx view', () => {
  const tx = makeTransaction(BASE)
  for (const f of CANONICAL_FIELDS) assert.ok(f in tx, f)
  assert.equal(isCanonical(tx), true)
  assert.equal(tx.amountCents, -1234)
  assert.equal(tx.amount, -12.34)
  assert.equal(tx.currency, 'CAD')
  assert.equal(tx.rawDescription, 'TIM HORTONS #0042')
  assert.equal(tx.merchant, 'TIM HORTONS')
  assert.equal(tx.source, 'td')
  assert.equal(tx.sourceTxId, null)
  assert.equal(tx.direction, 'debit')
  assert.equal(tx.category.primary, 'FOOD_AND_DRINK')
  assert.match(tx.id, /^td:[0-9a-f]{20}$/)
})

test('canonical ids are stable and de-dup across syncs, but differ by account, amount, date and description', () => {
  const a = makeTransaction(BASE)
  assert.equal(makeTransaction({ ...BASE, rawDescription: 'tim hortons #0042' }).id, a.id, 'case and spacing do not matter')
  assert.notEqual(makeTransaction({ ...BASE, accountId: 'td:savings-9' }).id, a.id)
  assert.notEqual(makeTransaction({ ...BASE, amountCents: -1235 }).id, a.id)
  assert.notEqual(makeTransaction({ ...BASE, date: '2026-12-02' }).id, a.id)
  assert.notEqual(makeTransaction({ ...BASE, rawDescription: 'STARBUCKS' }).id, a.id)
  const { list, removed } = dedupeById([a, makeTransaction(BASE), makeTransaction({ ...BASE, amountCents: 500 })])
  assert.equal(list.length, 2)
  assert.equal(removed, 1)
})

test('makeTransaction refuses incomplete rows instead of guessing', () => {
  assert.equal(makeTransaction({ ...BASE, date: 'Dec 1' }), null)
  assert.equal(makeTransaction({ ...BASE, amountCents: 12.5 }), null)
  assert.equal(makeTransaction({ ...BASE, rawDescription: '  ' }), null)
  assert.equal(makeTransaction({ ...BASE, source: '' }), null)
})

test('KOHO is converted to the canonical model and keeps its pre-model ids', () => {
  const raw = { date: '2026-12-05', description: 'TIM HORTONS #1234', amountText: '-$4.75', pending: false }
  const tx = normalizeKohoTransaction(raw, 'koho:spending')
  assert.equal(isCanonical(tx), true)
  assert.equal(tx.source, 'koho')
  assert.equal(tx.amountCents, -475)
  assert.equal(tx.amount, -4.75)
  assert.equal(tx.id, txId('koho:spending', { date: '2026-12-05', amount: -4.75, description: 'TIM HORTONS #1234' }))
  assert.equal(tx.id, canonicalTxId('koho', 'koho:spending', { date: '2026-12-05', amountCents: -475, rawDescription: 'TIM HORTONS #1234' }))
  const row = normalizeKohoTransaction(parseKohoRowText('Flowave Digital\n1:28 PM • Nov 20 • Bills and Services\n$45.00'), 'koho:spending')
  assert.equal(row.category.primary, 'GENERAL_SERVICES')
  assert.equal(row.amountCents, -4500)
  const payload = buildLinkedPayload({ accounts: [], transactions: [tx, row], windowFrom: '2026-09-01', windowTo: '2026-12-06' })
  assert.equal(validateSync(payload), null)
})

test('categorize handles French descriptions and transfers', () => {
  assert.equal(categorize('Virement Interac reçu', 5000).primary, 'TRANSFER_IN')
  assert.equal(categorize('E-TRANSFER SENT', -5000).primary, 'TRANSFER_OUT')
  assert.equal(categorize('PAIE ACME INC', 100000).primary, 'INCOME')
  assert.equal(categorize('FRAIS MENSUELS', -395).primary, 'BANK_FEES')
  assert.equal(categorize('SOMETHING ELSE', -100).primary, 'UNKNOWN')
  assert.equal(cleanMerchant('STM 0042'), 'STM')
})
