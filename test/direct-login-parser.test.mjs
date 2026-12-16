import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeTransaction, toCents } from '../scripts/bank-sync/model.mjs'

const FIXTURES = path.join(process.cwd(), 'test', 'fixtures', 'direct-login')
const SOURCE = 'direct-login'
const ACCOUNT_ID = 'direct-login:acct-001'

/** Tiny HTML table row parser for the fake fixture only. Never used on real bank sites. */
function parseHtmlStatement(html) {
  const rows = []
  const rowRe = /<tr>\s*<td>([^<]+)<\/td>\s*<td>([^<]+)<\/td>\s*<td>([^<]+)<\/td>\s*<\/tr>/g
  let m
  while ((m = rowRe.exec(html)) !== null) {
    const date = m[1].trim()
    const description = m[2].trim()
    const amountText = m[3].trim()
    const amount = Number(amountText.replace(/[^0-9.-]/g, ''))
    rows.push({ date, description, amount })
  }
  return rows
}

/** Parse the JSON fixture into raw transaction rows. */
function parseJsonTransactions(json) {
  const data = JSON.parse(json)
  return (data.transactions ?? []).map((t) => ({
    date: t.date,
    description: t.description,
    amount: t.amount,
    merchant: t.merchant,
    pending: !!t.pending,
  }))
}

test('HTML fixture parses into canonical transactions via makeTransaction', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'sample-statement.html'), 'utf8')
  const rows = parseHtmlStatement(html)
  assert.equal(rows.length, 5)

  const txs = rows.map((r) => {
    const tx = makeTransaction({
      source: SOURCE,
      accountId: ACCOUNT_ID,
      date: r.date,
      amountCents: toCents(r.amount),
      currency: 'CAD',
      rawDescription: r.description,
      merchant: r.description,
    })
    assert.ok(tx, `makeTransaction returned null for ${r.description}`)
    return tx
  })

  assert.equal(txs.length, 5)
  assert.deepEqual(txs.map((t) => t.amountCents), [-500, -4230, 250000, -6000, -8500])
  assert.deepEqual(txs.map((t) => t.date), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-07'])
  assert.deepEqual(txs.map((t) => t.rawDescription), ['Coffee Shop', 'Grocery Store', 'Payroll Deposit', 'Gas Station', 'Internet Bill'])
  assert.deepEqual(txs.map((t) => t.source), ['direct-login', 'direct-login', 'direct-login', 'direct-login', 'direct-login'])
  assert.deepEqual(txs.map((t) => t.accountId), [ACCOUNT_ID, ACCOUNT_ID, ACCOUNT_ID, ACCOUNT_ID, ACCOUNT_ID])
  assert.deepEqual(txs.map((t) => t.currency), ['CAD', 'CAD', 'CAD', 'CAD', 'CAD'])
  assert.ok(txs.every((t) => t.id.startsWith('direct-login:')))
})

test('JSON fixture parses into canonical transactions via makeTransaction', () => {
  const json = fs.readFileSync(path.join(FIXTURES, 'sample-transactions.json'), 'utf8')
  const rows = parseJsonTransactions(json)
  assert.equal(rows.length, 5)

  const txs = rows.map((r) => {
    const tx = makeTransaction({
      source: SOURCE,
      accountId: ACCOUNT_ID,
      date: r.date,
      amountCents: toCents(r.amount),
      currency: 'CAD',
      rawDescription: r.description,
      merchant: r.merchant,
      pending: r.pending,
    })
    assert.ok(tx, `makeTransaction returned null for ${r.description}`)
    return tx
  })

  assert.equal(txs.length, 5)
  assert.deepEqual(txs.map((t) => t.amountCents), [-500, -4230, 250000, -6000, -8500])
  assert.deepEqual(txs.map((t) => t.pending), [false, false, false, true, false])
  assert.deepEqual(txs.map((t) => t.merchant), ['Coffee Shop', 'Grocery Store', 'Employer Inc', 'Shell', 'Bell'])
  assert.ok(txs.every((t) => t.id.startsWith('direct-login:')))
  assert.ok(txs.every((t) => t.accountId === ACCOUNT_ID))
})

test('canonical ids are stable across re-parse of the same fixture', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'sample-statement.html'), 'utf8')
  const rows = parseHtmlStatement(html)
  const first = rows.map((r) => makeTransaction({ source: SOURCE, accountId: ACCOUNT_ID, date: r.date, amountCents: toCents(r.amount), currency: 'CAD', rawDescription: r.description, merchant: r.description }))
  const second = rows.map((r) => makeTransaction({ source: SOURCE, accountId: ACCOUNT_ID, date: r.date, amountCents: toCents(r.amount), currency: 'CAD', rawDescription: r.description, merchant: r.description }))
  assert.deepEqual(first.map((t) => t.id), second.map((t) => t.id))
})

test('makeTransaction refuses incomplete rows instead of guessing', () => {
  assert.equal(makeTransaction({ source: SOURCE, accountId: ACCOUNT_ID, date: '2026-12-01', amountCents: null, currency: 'CAD', rawDescription: 'x', merchant: 'x' }), null)
  assert.equal(makeTransaction({ source: SOURCE, accountId: ACCOUNT_ID, date: 'not-a-date', amountCents: -500, currency: 'CAD', rawDescription: 'x', merchant: 'x' }), null)
  assert.equal(makeTransaction({ source: SOURCE, accountId: ACCOUNT_ID, date: '2026-12-01', amountCents: -500, currency: 'CAD', rawDescription: '', merchant: '' }), null)
})
