import test from 'node:test'
import assert from 'node:assert/strict'
import {
  provider, isLoggedIn, ensureLogin, listAccounts, readBalance, readTransactions,
  dedupeTransactions, withLastKnownBalances, buildPayload, status, isConfigured,
} from '../scripts/bank-sync/providers/direct-login.mjs'

test('direct-login provider exposes the standard interface', () => {
  assert.equal(provider.id, 'direct-login')
  assert.equal(provider.name, 'Direct bank login')
  assert.equal(provider.beta, true)
  assert.match(provider.loginUrl, /^$/)
  for (const fn of ['isLoggedIn', 'listAccounts', 'readBalance', 'readTransactions', 'ensureLogin', 'withLastKnownBalances', 'dedupeTransactions', 'buildPayload']) {
    assert.equal(typeof provider[fn], 'function', `provider.${fn}`)
  }
})

test('status always reports not configured and never connected', async () => {
  const st = await status()
  assert.equal(st.configured, false)
  assert.equal(st.connected, false)
  assert.equal(st.hasCursor, false)
})

test('isConfigured always returns false', () => {
  assert.equal(isConfigured(), false)
})

test('isLoggedIn always returns false', async () => {
  assert.equal(await isLoggedIn(), false)
})

test('ensureLogin throws NOT_CONFIGURED and never logs in', async () => {
  let threw = false
  try { await ensureLogin() } catch (e) {
    threw = true
    assert.equal(e.code, 'NOT_CONFIGURED')
    assert.ok(e.message.includes('not implemented'))
  }
  assert.equal(threw, true)
})

test('listAccounts returns empty (never contacts a bank site)', async () => {
  const result = await listAccounts()
  assert.deepEqual(result.accounts, [])
  assert.deepEqual(result.txOnly, [])
  assert.equal(result.skipped, 0)
})

test('readBalance returns null (never reads from a bank site)', async () => {
  assert.equal(await readBalance(), null)
})

test('readTransactions returns empty (never reads from a bank site)', async () => {
  const result = await readTransactions()
  assert.deepEqual(result.transactions, [])
  assert.equal(result.skipped, 0)
})

test('dedupeTransactions collapses identical ids', () => {
  const txs = [
    { id: 't1', date: '2026-12-01', amountCents: -500 },
    { id: 't1', date: '2026-12-01', amountCents: -500 },
    { id: 't2', date: '2026-12-02', amountCents: -300 },
  ]
  const { list } = dedupeTransactions(txs)
  assert.equal(list.length, 2)
})

test('withLastKnownBalances carries txOnly forward with stored balance, omits without', () => {
  const accounts = [{ id: 'dl:a', name: 'Acc', balance: 100 }]
  const txOnly = [{ id: 'dl:b', name: 'NoBalance' }]
  const out = withLastKnownBalances(accounts, txOnly, [])
  assert.equal(out.accounts.length, 2)
  assert.equal(out.omitted.length, 1)
})

test('withLastKnownBalances carries balance from stored account', () => {
  const accounts = [{ id: 'dl:a', name: 'Acc', balance: 100 }]
  const txOnly = [{ id: 'dl:b', name: 'Carried', balance: null }]
  const stored = [{ id: 'dl:b', name: 'Carried', balance: 50, class: 'cash', type: 'depository', subtype: 'checking', currency: 'CAD' }]
  const out = withLastKnownBalances(accounts, txOnly, stored)
  assert.equal(out.carried.length, 1)
  assert.equal(out.omitted.length, 0)
  assert.equal(out.accounts.find((a) => a.id === 'dl:b').balance, 50)
})

test('buildPayload produces levels-linked-v1 format', () => {
  const accounts = [{ id: 'dl:a', name: 'Acc', class: 'cash', balance: 100, currency: 'CAD' }]
  const transactions = [{ id: 't1', accountId: 'dl:a', date: '2026-12-01', amountCents: -500, currency: 'CAD', rawDescription: 'x', merchant: 'x', pending: false, category: { primary: 'x', detailed: 'x', confidence: 'low' } }]
  const p = buildPayload({ accounts, transactions, windowFrom: '2026-09-01', windowTo: '2026-12-01' })
  assert.equal(p.format, 'levels-linked-v1')
  assert.equal(p.source, 'Direct bank login (headless, not yet implemented)')
  assert.equal(p.scope, 'institution')
  assert.equal(p.institutions[0].id, 'direct-login')
  assert.equal(p.accounts.length, 1)
  assert.equal(p.transactions.length, 1)
})
