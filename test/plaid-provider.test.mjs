import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isLoggedIn, ensureLogin, listAccounts, readBalance, readTransactions,
  dedupeTransactions, withLastKnownBalances, buildPayload,
  createLinkToken, exchangePublicToken, removeItem, status as plaidStatus,
  provider, __resetSyncCache,
} from '../scripts/bank-sync/providers/plaid.mjs'
import { __setSpawnFn, __resetSpawnFn } from '../scripts/bank-sync/keychain-plaid.mjs'

function createMockSpawn(responses, seen = {}) {
  return (cmd, args) => {
    seen.cmd = cmd
    seen.args = [...args]
    seen.stdin = ''
    const key = args.join(' ')
    const response = responses.get(key) || { code: 1, stdout: '', stderr: 'not mocked' }
    const child = {
      stdin: { write: (data) => { seen.stdin += String(data) }, end: () => {}, on: () => {} },
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
    return child
  }
}

function mockKeychain(configured, hasToken) {
  const responses = new Map()
  if (configured) {
    responses.set('find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'cid\n', stderr: '' })
    responses.set('find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' })
  } else {
    responses.set('find-generic-password -s levels-plaid -a client_id -w', { code: 44, stdout: '', stderr: 'not found' })
    responses.set('find-generic-password -s levels-plaid -a secret -w', { code: 44, stdout: '', stderr: 'not found' })
  }
  if (hasToken) {
    responses.set('find-generic-password -s levels-plaid -a access_token -w', { code: 0, stdout: 'access-sandbox\n', stderr: '' })
  } else {
    responses.set('find-generic-password -s levels-plaid -a access_token -w', { code: 44, stdout: '', stderr: 'not found' })
  }
  const seen = {}
  __setSpawnFn(createMockSpawn(responses, seen))
  return seen
}

test('provider exposes the standard interface', () => {
  assert.equal(provider.id, 'plaid')
  assert.equal(provider.name, 'Plaid')
  assert.match(provider.loginUrl, /^https:\/\//)
  assert.equal(provider.beta, true)
  for (const fn of ['isLoggedIn', 'listAccounts', 'readBalance', 'readTransactions', 'ensureLogin', 'withLastKnownBalances', 'dedupeTransactions', 'buildPayload']) {
    assert.equal(typeof provider[fn], 'function', `provider.${fn}`)
  }
})

test('PLAID_NOT_CONFIGURED when no credentials in Keychain', async () => {
  mockKeychain(false, false)
  let threw = false
  try { await plaidStatus() } catch (e) { threw = true }
  assert.equal(threw, false)
  const st = await plaidStatus()
  assert.equal(st.configured, false)
  assert.equal(st.connected, false)
  __resetSpawnFn()
})

test('status returns configured + connected when both present', async () => {
  mockKeychain(true, true)
  const st = await plaidStatus()
  assert.equal(st.configured, true)
  assert.equal(st.connected, true)
  assert.equal(st.hasCursor, false)
  __resetSpawnFn()
})

test('isLoggedIn returns true only when access token stored', async () => {
  mockKeychain(true, true)
  assert.equal(await isLoggedIn(null), true)
  __resetSpawnFn()

  mockKeychain(true, false)
  assert.equal(await isLoggedIn(null), false)
  __resetSpawnFn()
})

test('ensureLogin throws NEEDS_SIGNIN when not connected (headless)', async () => {
  mockKeychain(true, false)
  let threw = false
  try { await ensureLogin(null) } catch (e) {
    threw = true
    assert.equal(e.code, 'NEEDS_SIGNIN')
  }
  assert.equal(threw, true)
  __resetSpawnFn()
})

test('normalizePlaidAccount produces canonical account shape', async () => {
  // import named exports are not directly exported; test via listAccounts with mocked fetch
  mockKeychain(true, true)
  const seen = {}
  const fetchImpl = async (url, opts) => {
    seen.url = url
    seen.body = JSON.parse(opts.body)
    return {
      ok: true,
      json: async () => ({
        institution: { name: 'Test Bank' },
        accounts: [{
          account_id: 'A123',
          name: 'Chequing',
          mask: '1234',
          type: 'depository',
          subtype: 'checking',
          balances: { current: 1234.56, available: 1000.00, iso_currency_code: 'CAD' },
        }],
      }),
    }
  }
  const { accounts } = await listAccounts(null, { fetchImpl })
  __resetSpawnFn()
  assert.equal(accounts.length, 1)
  assert.equal(accounts[0].id, 'plaid:44b6e7cc9a53c0a1')
  assert.equal(accounts[0].name, 'Chequing')
  assert.equal(accounts[0].balance, 1234.56)
  assert.equal(accounts[0].currency, 'CAD')
  assert.equal(accounts[0].class, 'cash')
  assert.equal(accounts[0].mask, '1234')
})

test('normalizePlaidTransaction negates amount (Plaid positive=out -> canonical negative=out)', async () => {
  __resetSyncCache()
  // Exercise through readTransactions -> syncAllTransactions -> normalizePlaidTransaction
  mockKeychain(true, true)
  const fetched = []
  const fetchImpl = async (url, opts) => {
    fetched.push(url)
    const body = JSON.parse(opts.body)
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'B' }, accounts: [{ account_id: 'A1', name: 'Acc', balances: { current: 10, iso_currency_code: 'CAD' } }] }) }
    }
    // transactions/sync
    return {
      ok: true,
      json: async () => ({
        added: [{
          transaction_id: 't1', account_id: 'A1', date: '2026-12-01', name: 'Coffee Shop',
          amount: 5.00, iso_currency_code: 'CAD', pending: false, category: ['Food', 'Dining'], merchant_name: 'Coffee Shop',
        }],
        modified: [], removed: [],
        has_more: false, next_cursor: 'cursor-1',
      }),
    }
  }
  const { transactions } = await readTransactions(null, { id: 'plaid:16a36e86f6fed5d4' }, {}, { fetchImpl })
  __resetSpawnFn()
  assert.equal(transactions.length, 1)
  // Plaid amount 5.00 (out) -> canonical -500 cents
  assert.equal(transactions[0].amountCents, -500)
  assert.equal(transactions[0].date, '2026-12-01')
  assert.equal(transactions[0].rawDescription, 'Coffee Shop')
  assert.equal(transactions[0].pending, false)
})

test('transactions/sync pagination: follows next_cursor until has_more false', async () => {
  __resetSyncCache()
  mockKeychain(true, true)
  const calls = []
  let page = 0
  const fetchImpl = async (url, opts) => {
    calls.push(JSON.parse(opts.body).cursor)
    const body = JSON.parse(opts.body)
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'B' }, accounts: [{ account_id: 'A1', name: 'Acc', balances: { current: 10, iso_currency_code: 'CAD' } }] }) }
    }
    page++
    if (page === 1) {
      return { ok: true, json: async () => ({ added: [], modified: [], removed: [], has_more: true, next_cursor: 'cursor-2' }) }
    }
    return { ok: true, json: async () => ({ added: [], modified: [], removed: [], has_more: false, next_cursor: 'cursor-3' }) }
  }
  await readTransactions(null, { id: 'plaid:x' }, {}, { fetchImpl })
  __resetSpawnFn()
  // First call has no cursor; subsequent calls use next_cursor
  assert.equal(calls[0], undefined)
  assert.equal(calls[1], 'cursor-2')
})

test('ITEM_LOGIN_REQUIRED error code propagates from Plaid API', async () => {
  mockKeychain(true, true)
  const fetchImpl = async () => {
    const res = new Response(JSON.stringify({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login required' }), { status: 400 })
    return res
  }
  let threw = false
  try { await listAccounts(null, { fetchImpl }) } catch (e) {
    threw = true
    assert.equal(e.code, 'ITEM_LOGIN_REQUIRED')
  }
  assert.equal(threw, true)
  __resetSpawnFn()
})

test('createLinkToken calls /link/token/create with credentials from Keychain', async () => {
  mockKeychain(true, false)
  const sent = {}
  const fetchImpl = async (url, opts) => {
    sent.url = url
    sent.body = JSON.parse(opts.body)
    return { ok: true, json: async () => ({ link_token: 'link-sandbox-token' }) }
  }
  const out = await createLinkToken({ fetchImpl })
  __resetSpawnFn()
  assert.equal(out.link_token, 'link-sandbox-token')
  assert.equal(sent.url, 'https://sandbox.plaid.com/link/token/create')
  assert.equal(sent.body.client_id, 'cid')
  assert.equal(sent.body.secret, 'sec')
  assert.deepEqual(sent.body.products, ['transactions'])
})

test('exchangePublicToken exchanges and stores access token in Keychain', async () => {
  mockKeychain(true, false)
  const seen = {}
  const stored = {}
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'cid\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a access_token -U -w', { code: 0, stdout: '', stderr: '' }],
  ]), seen)
  __setSpawnFn(mockSpawn)
  const fetchImpl = async () => ({ ok: true, json: async () => ({ access_token: 'access-new', item_id: 'item-1' }) })
  const out = await exchangePublicToken('public-123', { fetchImpl })
  __resetSpawnFn()
  assert.equal(out.access_token, 'access-new')
  assert.equal(out.item_id, 'item-1')
  assert.equal(seen.stdin, 'access-new\naccess-new\n')
})

test('buildPayload produces levels-linked-v1 format', () => {
  const accounts = [{ id: 'plaid:a', name: 'Acc', class: 'cash', balance: 100, currency: 'CAD' }]
  const transactions = [{ id: 't1', accountId: 'plaid:a', date: '2026-12-01', amountCents: -500, currency: 'CAD', rawDescription: 'x', merchant: 'x', pending: false, category: { primary: 'x', detailed: 'x', confidence: 'low' } }]
  const p = buildPayload({ accounts, transactions, windowFrom: '2026-09-01', windowTo: '2026-12-01' })
  assert.equal(p.format, 'levels-linked-v1')
  assert.equal(p.source, 'Plaid (read-only, via Plaid API, on this Mac)')
  assert.equal(p.scope, 'institution')
  assert.equal(p.accounts.length, 1)
  assert.equal(p.transactions.length, 1)
  assert.equal(p.institutions[0].id, 'plaid')
})

test('withLastKnownBalances carries txOnly accounts forward', () => {
  const accounts = [{ id: 'plaid:a', name: 'Acc', balance: 100 }]
  const txOnly = [{ id: 'plaid:b', name: 'NoBalance', balance: null }]
  const out = withLastKnownBalances(accounts, txOnly, [])
  assert.equal(out.accounts.length, 2)
  assert.equal(out.omitted.length, 1) // no previous balance -> omitted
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
