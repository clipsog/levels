import test from 'node:test'
import assert from 'node:assert/strict'
import { unlinkSync, readdirSync } from 'node:fs'
import path from 'node:path'
import {
  isLoggedIn, ensureLogin, listAccounts, readBalance, readTransactions,
  dedupeTransactions, withLastKnownBalances, buildPayload,
  createLinkToken, exchangePublicToken, removeItem, status as plaidStatus,
  provider, __resetSyncCache,
  readHoldingsForAll, readInvestmentTransactionsForAll,
} from '../scripts/bank-sync/providers/plaid.mjs'
import { __setSpawnFn, __resetSpawnFn } from '../scripts/bank-sync/keychain-plaid.mjs'

function clearCursorFiles() {
  const dir = path.join(process.cwd(), 'data', 'bank-sync')
  try {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('plaid-cursor-') && name.endsWith('.json')) {
        try { unlinkSync(path.join(dir, name)) } catch {}
      }
    }
  } catch {}
}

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
  // No multi-item index by default (legacy single-token path)
  responses.set('find-generic-password -s levels-plaid -a access_token:index -w', { code: 44, stdout: '', stderr: 'not found' })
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
  clearCursorFiles()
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
  clearCursorFiles()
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

test('listAccounts gracefully handles ITEM_LOGIN_REQUIRED (skips item, no throw)', async () => {
  mockKeychain(true, true)
  const fetchImpl = async () => {
    const res = new Response(JSON.stringify({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login required' }), { status: 400 })
    return res
  }
  const result = await listAccounts(null, { fetchImpl })
  assert.equal(result.accounts.length, 0)
  assert.equal(result.txOnly.length, 0)
  __resetSpawnFn()
})

test('readTransactions propagates ITEM_LOGIN_REQUIRED from sync', async () => {
  mockKeychain(true, true)
  __resetSyncCache()
  const fetchImpl = async () => {
    const res = new Response(JSON.stringify({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login required' }), { status: 400 })
    return res
  }
  let threw = false
  try { await readTransactions(null, { id: 'plaid:x' }, {}, { fetchImpl }) } catch (e) {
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

test('exchangePublicToken exchanges and stores access token in Keychain per item_id', async () => {
  mockKeychain(true, false)
  const seen = {}
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'cid\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:index -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['-i add-generic-password -s levels-plaid -a access_token:item-1 -U -w', { code: 0, stdout: '', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a access_token:index -U -w', { code: 0, stdout: '', stderr: '' }],
  ]), seen)
  __setSpawnFn(mockSpawn)
  const fetchImpl = async () => ({ ok: true, json: async () => ({ access_token: 'access-new', item_id: 'item-1' }) })
  const out = await exchangePublicToken('public-123', { fetchImpl })
  __resetSpawnFn()
  assert.equal(out.access_token, 'access-new')
  assert.equal(out.item_id, 'item-1')
  // Password fed via stdin (never argv) for the token write.
  assert.ok(seen.stdin === 'access-new\naccess-new\n' || seen.stdin === '["item-1"]\n["item-1"]\n')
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

/* ---------- multi-item tests ---------- */

test('status returns itemIds for multi-item configuration', async () => {
  clearCursorFiles()
  // Not configured (no client_id/secret), but index has items
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['find-generic-password -s levels-plaid -a access_token:index -w', { code: 0, stdout: '["item-1","item-2"]\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:item-1 -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['find-generic-password -s levels-plaid -a access_token:item-2 -w', { code: 44, stdout: '', stderr: 'not found' }],
  ]))
  __setSpawnFn(mockSpawn)
  const st = await plaidStatus()
  assert.equal(st.configured, false)
  assert.equal(st.connected, false)
  assert.deepEqual(st.itemIds, ['item-1', 'item-2'])
  __resetSpawnFn()
})

test('listAccounts aggregates accounts from multiple items', async () => {
  clearCursorFiles()
  __resetSyncCache()
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'cid\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:index -w', { code: 0, stdout: '["item-1","item-2"]\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:item-1 -w', { code: 0, stdout: 'tok-1\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:item-2 -w', { code: 0, stdout: 'tok-2\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)

  let callCount = 0
  const fetchImpl = async (url, opts) => {
    callCount++
    const body = JSON.parse(opts.body)
    return {
      ok: true,
      json: async () => ({
        institution: { name: `Bank ${body.access_token.slice(-1)}` },
        accounts: [{
          account_id: `acc-${body.access_token.slice(-1)}`,
          name: `Account ${body.access_token.slice(-1)}`,
          mask: '1234',
          type: 'depository',
          subtype: 'checking',
          balances: { current: 100 * body.access_token.slice(-1), iso_currency_code: 'CAD' },
        }],
      }),
    }
  }

  const { accounts } = await listAccounts(null, { fetchImpl })
  __resetSpawnFn()
  assert.equal(accounts.length, 2)
  assert.equal(callCount, 2) // one accounts/get per item
})

test('removeItem with item_id removes only that item', async () => {
  clearCursorFiles()
  const seen = {}
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a access_token:index -w', { code: 0, stdout: '["item-1","item-2"]\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a access_token:item-1 -w', { code: 0, stdout: 'tok-1\n', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a access_token:item-1 -U -w', { code: 0, stdout: '', stderr: '' }],
    ['delete-generic-password -s levels-plaid -a access_token:item-1', { code: 0, stdout: '', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a access_token:index -U -w', { code: 0, stdout: '', stderr: '' }],
  ]), seen)
  __setSpawnFn(mockSpawn)
  const fetchImpl = async () => ({ ok: true, json: async () => ({}) })
  await removeItem('item-1', { fetchImpl })
  __resetSpawnFn()
  // Last write updates the index (removed item-1)
  assert.ok(seen.args.includes('access_token:index'))
})

/* ---------- removed / modified / transactionsError tests ---------- */

test('readTransactions returns added, modified and removed transactions from /transactions/sync', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body)
    if (url.endsWith('/transactions/sync')) {
      return { ok: true, json: async () => ({ added: [{ transaction_id: 't1', account_id: 'A1', date: '2026-12-01', name: 'Coffee', amount: 5.00, iso_currency_code: 'CAD', pending: false, category: ['Food'], merchant_name: 'Coffee' }], modified: [{ transaction_id: 't2', account_id: 'A1', date: '2026-12-02', name: 'Coffee', amount: 7.00, iso_currency_code: 'CAD', pending: false, category: ['Food'], merchant_name: 'Coffee' }], removed: ['t3'], has_more: false, next_cursor: 'c1' }) }
    }
    return { ok: true, json: async () => ({ added: [], modified: [], removed: [], has_more: false }) }
  }
  const result = await readTransactions(null, { id: 'plaid:16a36e86f6fed5d4' }, {}, { fetchImpl })
  __resetSpawnFn()
  assert.equal(result.transactions.length, 2) // added + modified for the account
  assert.equal(result.modified.length, 1)
  assert.deepEqual(result.removed, ['t3'])
  assert.equal(result.transactions[0].amountCents, -500)
  assert.equal(result.transactions[1].amountCents, -700)
})

test('readTransactions captures transactionsError for items without transactions', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'Wealthsimple' }, accounts: [{ account_id: 'A1', name: 'Investments', balances: { current: 5000, iso_currency_code: 'CAD' } }] }) }
    }
    // transactions/sync fails: item doesn't support transactions
    const res = new Response(JSON.stringify({ error_code: 'PRODUCT_NOT_READY', error_message: 'transactions product not available for this item' }), { status: 400 })
    return res
  }
  const result = await readTransactions(null, { id: 'plaid:16a36e86f6fed5d4' }, {}, { fetchImpl })
  __resetSpawnFn()
  assert.ok(result.transactionsError)
  assert.equal(result.transactionsError.code, 'PRODUCT_NOT_READY')
  assert.equal(result.transactions.length, 0)
})

/* ---------- buildPayload with removedTransactionIds ---------- */

test('buildPayload includes removedTransactionIds when non-empty', () => {
  const p = buildPayload({ accounts: [], transactions: [], windowFrom: '2026-09-01', windowTo: '2026-12-01', removedTransactionIds: ['t1', 't2'] })
  assert.deepEqual(p.removedTransactionIds, ['t1', 't2'])
})

test('buildPayload omits removedTransactionIds when empty', () => {
  const p = buildPayload({ accounts: [], transactions: [], windowFrom: '2026-09-01', windowTo: '2026-12-01', removedTransactionIds: [] })
  assert.equal(p.removedTransactionIds, undefined)
})

/* ---------- investments: holdings ---------- */

test('normalizePlaidHolding via readHoldings: ticker, name, qty, price, value, cost, currency', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body)
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'Wealthsimple' }, accounts: [{ account_id: 'A1', name: 'TFSA', balances: { current: 5000, iso_currency_code: 'CAD' } }] }) }
    }
    // investments/holdings/get
    return {
      ok: true,
      json: async () => ({
        securities: [{ security_id: 'S1', ticker_symbol: 'SHOP', name: 'Shopify Inc.', type: 'equity', close_price: 75.50, close_price_as_of: '2026-12-01' }],
        holdings: [{
          account_id: 'A1', security_id: 'S1', institution_value: 755.00, institution_price: 75.50, institution_price_as_of: '2026-12-01',
          quantity: 10, cost_basis: 700.00, iso_currency_code: 'CAD',
        }],
      }),
    }
  }
  const result = await readHoldingsForAll({ fetchImpl })
  __resetSpawnFn()
  assert.equal(result.holdings.length, 1)
  assert.equal(result.holdings[0].accountId, 'plaid:16a36e86f6fed5d4') // sha256('A1')
  assert.equal(result.holdings[0].ticker, 'SHOP')
  assert.equal(result.holdings[0].name, 'Shopify Inc.')
  assert.equal(result.holdings[0].type, 'equity')
  assert.equal(result.holdings[0].qty, 10)
  assert.equal(result.holdings[0].price, 75.50)
  assert.equal(result.holdings[0].value, 755.00)
  assert.equal(result.holdings[0].cost, 700.00)
  assert.equal(result.holdings[0].currency, 'CAD')
})

test('readHoldings returns empty holdings and error when PRODUCTS_NOT_SUPPORTED', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async (url) => {
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'Bank' }, accounts: [{ account_id: 'A1', name: 'Chequing', balances: { current: 100, iso_currency_code: 'CAD' } }] }) }
    }
    const res = new Response(JSON.stringify({ error_code: 'PRODUCTS_NOT_SUPPORTED', error_message: 'investments product not supported for this item' }), { status: 400 })
    return res
  }
  const result = await readHoldingsForAll({ fetchImpl })
  __resetSpawnFn()
  assert.equal(result.holdings.length, 0)
  assert.equal(result.itemsWithError.length, 1)
  assert.equal(result.itemsWithError[0].error.code, 'PRODUCTS_NOT_SUPPORTED')
})

test('readHoldings propagates ITEM_LOGIN_REQUIRED', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async () => {
    const res = new Response(JSON.stringify({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'login required' }), { status: 400 })
    return res
  }
  let threw = false
  try { await readHoldingsForAll({ fetchImpl }) } catch (e) { threw = true; assert.equal(e.code, 'ITEM_LOGIN_REQUIRED') }
  assert.equal(threw, true)
  __resetSpawnFn()
})

/* ---------- investments: investment transactions ---------- */

test('normalizePlaidInvestmentTransaction via readInvestmentTransactionsForAll: buy/sell/dividend/fee signs', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  let callCount = 0
  const fetchImpl = async (url, opts) => {
    callCount++
    const body = JSON.parse(opts.body)
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'B' }, accounts: [{ account_id: 'A1', name: 'Brokerage', balances: { current: 10, iso_currency_code: 'CAD' } }] }) }
    }
    // investments/transactions/get
    return {
      ok: true,
      json: async () => ({
        investment_transactions: [
          { investment_transaction_id: 'it1', account_id: 'A1', date: '2026-11-01', name: 'Buy SHOP', amount: 100.00, iso_currency_code: 'CAD', type: 'buy' },
          { investment_transaction_id: 'it2', account_id: 'A1', date: '2026-11-02', name: 'Sell SHOP', amount: 120.00, iso_currency_code: 'CAD', type: 'sell' },
          { investment_transaction_id: 'it3', account_id: 'A1', date: '2026-11-03', name: 'Dividend', amount: 5.00, iso_currency_code: 'CAD', type: 'dividend' },
          { investment_transaction_id: 'it4', account_id: 'A1', date: '2026-11-04', name: 'Fee', amount: 1.99, iso_currency_code: 'CAD', type: 'fee' },
        ],
        total_investment_transactions: 4,
      }),
    }
  }
  const result = await readInvestmentTransactionsForAll({ fetchImpl })
  __resetSpawnFn()
  assert.equal(result.transactions.length, 4)
  // Plaid: buy/fee positive = money out -> canonical negative; sell/dividend positive = money in -> canonical positive
  assert.equal(result.transactions[0].amountCents, -10000) // buy 100.00
  assert.equal(result.transactions[1].amountCents, 12000) // sell 120.00
  assert.equal(result.transactions[2].amountCents, 500) // dividend 5.00
  assert.equal(result.transactions[3].amountCents, -199) // fee 1.99
  assert.equal(callCount, 1) // single page, all 4 fit
})

test('readInvestmentTransactionsForAll paginates until total reached', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  let pages = 0
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body)
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'B' }, accounts: [{ account_id: 'A1', name: 'Brokerage', balances: { current: 10, iso_currency_code: 'CAD' } }] }) }
    }
    pages++
    const offset = body.offset ?? 0
    if (pages === 1) {
      return { ok: true, json: async () => ({ investment_transactions: [{ investment_transaction_id: 'it1', account_id: 'A1', date: '2026-11-01', name: 'Buy', amount: 10.00, iso_currency_code: 'CAD', type: 'buy' }], total_investment_transactions: 2 }) }
    }
    return { ok: true, json: async () => ({ investment_transactions: [{ investment_transaction_id: 'it2', account_id: 'A1', date: '2026-11-02', name: 'Sell', amount: 12.00, iso_currency_code: 'CAD', type: 'sell' }], total_investment_transactions: 2 }) }
  }
  const result = await readInvestmentTransactionsForAll({ fetchImpl })
  __resetSpawnFn()
  assert.equal(result.transactions.length, 2)
  assert.equal(pages, 2)
})

test('readInvestmentTransactionsForAll returns empty and error when PRODUCTS_NOT_SUPPORTED', async () => {
  clearCursorFiles()
  __resetSyncCache()
  mockKeychain(true, true)
  const fetchImpl = async (url) => {
    if (url.endsWith('/accounts/get')) {
      return { ok: true, json: async () => ({ institution: { name: 'B' }, accounts: [{ account_id: 'A1', name: 'Chequing', balances: { current: 100, iso_currency_code: 'CAD' } }] }) }
    }
    const res = new Response(JSON.stringify({ error_code: 'PRODUCTS_NOT_SUPPORTED', error_message: 'investments product not supported' }), { status: 400 })
    return res
  }
  const result = await readInvestmentTransactionsForAll({ fetchImpl })
  __resetSpawnFn()
  assert.equal(result.transactions.length, 0)
  assert.equal(result.itemsWithError.length, 1)
  assert.equal(result.itemsWithError[0].error.code, 'PRODUCTS_NOT_SUPPORTED')
})

/* ---------- investments: buildPayload with holdings + investmentTransactions ---------- */

test('buildPayload includes holdings and investmentTransactions', () => {
  const h = [{ id: 'h1', accountId: 'plaid:a', ticker: 'SHOP', name: 'Shopify', type: 'equity', qty: 10, cost: 700, price: 75.5, value: 755, currency: 'CAD' }]
  const it = [{ id: 'it1', accountId: 'plaid:a', date: '2026-11-01', amountCents: -10000, currency: 'CAD', rawDescription: 'Buy SHOP', merchant: 'Buy SHOP', category: { primary: 'UNKNOWN', detailed: 'Buy SHOP', confidence: 'low' }, source: 'plaid', sourceTxId: null, class: 'investment', amount: -100, direction: 'debit', name: 'Buy SHOP', description: 'Buy SHOP', pending: false }]
  const p = buildPayload({ accounts: [], transactions: [], windowFrom: '2026-09-01', windowTo: '2026-12-01', holdings: h, investmentTransactions: it })
  assert.equal(p.holdings.length, 1)
  assert.equal(p.holdings[0].ticker, 'SHOP')
  assert.equal(p.investmentTransactions.length, 1)
  assert.equal(p.investmentTransactions[0].amountCents, -10000)
})

/* ---------- investments: link token requests investments consent ---------- */

test('createLinkToken requests additional_consented_products investments', async () => {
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
  assert.ok(Array.isArray(sent.body.additional_consented_products))
  assert.ok(sent.body.additional_consented_products.includes('investments'))
  assert.equal(sent.body.products[0], 'transactions')
})
