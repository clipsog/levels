import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STATE_VERSION,
  emptyBitcoinState,
  isSupportedStateVersion,
  migrateStateDocument,
  normalizeBitcoinState,
  normalizeBitcoinWallet,
} from '../src/bitcoin-state.mjs'

test('v4 vault documents migrate to v6 with an empty bitcoin section and everything else intact', () => {
  const v4 = {
    version: 4,
    accounts: [{ id: 'a1', name: 'Spending', kind: 'chequing', balance: 1234.56 }],
    cashflow: [{ id: 'f1', name: 'Pay', type: 'income', amount: 100, category: 'Income', counted: true, note: '' }],
    budget: { categories: [], spends: [] },
    debts: [],
    linkedPrefs: { dupOf: { x: 'y' }, txCategory: {}, merchantCategory: {}, dismissed: [] },
    pending: { items: [], fxOverride: null },
  }
  const out = migrateStateDocument(v4)
  assert.equal(out.version, STATE_VERSION)
  assert.deepEqual(out.bitcoin, { wallets: [] })
  assert.deepEqual(out.accounts, [{ id: 'a1', name: 'Spending', kind: 'chequing', balance: 1234.56 }])
  assert.equal(out.cashflow.length, 1)
  assert.equal(out.linkedPrefs.dupOf.x, 'y')
  assert.equal(isSupportedStateVersion(4), true)
  assert.equal(isSupportedStateVersion(5), true)
  assert.equal(isSupportedStateVersion(6), true)
  assert.equal(isSupportedStateVersion(3), false)
  assert.equal(isSupportedStateVersion(7), false)
})

test('v5 wallets and snapshots migrate to v6 without losing fields', () => {
  const doc = {
    version: 5,
    accounts: [],
    cashflow: [],
    bitcoin: {
      wallets: [
        {
          id: 'w1',
          name: 'Cold storage',
          network: 'bitcoin',
          externalDescriptor: 'tr(xpub.../0/*)#aaaa',
          internalDescriptor: 'tr(xpub.../1/*)#bbbb',
          changesetJson: '{"descriptor":"x"}',
          lastSyncedAt: '2026-12-16T10:00:00.000Z',
          snapshot: {
            externalDescriptor: 'tr(xpub.../0/*)#aaaa',
            internalDescriptor: 'tr(xpub.../1/*)#bbbb',
            network: 'bitcoin',
            balance: { confirmed: 150000, pending: 0, immature: 0, total: 150000 },
            nextReceive: { address: 'bc1ptest', index: 1 },
            utxos: [{ outpoint: 'aa:0', txid: 'aa', vout: 0, valueSats: 150000, keychain: 'external', index: 0, confirmed: true }],
            txs: [{ txid: 'aa', netSats: 150000, confirmed: true, height: 1, time: 1700000000 }],
            reused: [{ address: 'bc1ptest', index: 0, keychain: 'external', count: 2 }],
          },
          labels: [{ type: 'tx', ref: 'aa', label: 'Koho withdrawal', origin: 'levels' }],
        },
      ],
    },
  }
  const out = migrateStateDocument(doc)
  assert.equal(out.version, STATE_VERSION)
  assert.equal(out.version, 6)
  assert.equal(out.bitcoin.wallets.length, 1)
  const w = out.bitcoin.wallets[0]
  assert.equal(w.id, 'w1')
  assert.equal(w.snapshot.balance.total, 150000)
  assert.equal(w.snapshot.nextReceive.address, 'bc1ptest')
  assert.equal(w.snapshot.utxos[0].valueSats, 150000)
  assert.equal(w.snapshot.txs[0].height, 1)
  assert.equal(w.snapshot.reused[0].count, 2)
  assert.deepEqual(w.labels, [{ type: 'tx', ref: 'aa', label: 'Koho withdrawal', origin: 'levels' }])
  assert.deepEqual(w.broadcasts, [])
})

test('normalizeBitcoinState fills missing arrays and drops malformed entries', () => {
  const out = normalizeBitcoinState({
    bitcoin: {
      wallets: [
        null,
        { name: 'no id' },
        {
          id: 'w1',
          network: 'mars',
          changesetJson: 'x',
          snapshot: { network: 'nope', balance: { confirmed: 5 }, utxos: [null, { outpoint: 'o:1', valueSats: 7 }, { nope: true }], txs: 'bad', reused: [null] },
          labels: [
            { type: 'tx', ref: 'a', label: 'ok' },
            { type: 'addr', ref: '', label: 'drop' },
            { type: 'utxo', ref: 'a', label: 'drop' },
          ],
          broadcasts: [
            null,
            { txid: 'b'.repeat(64), broadcastAt: '2026-12-16T12:00:00.000Z', feeSats: 500, outputs: [
              { vout: 0, address: 'bc1precipient', amountSats: 9000, role: 'recipient' },
              { vout: 1, address: 'bc1pchange', amountSats: 500, role: 'change' },
              { vout: -1, amountSats: 1, role: 'recipient' },
            ] },
            { txid: '' },
          ],
        },
      ],
    },
  })
  assert.equal(out.wallets.length, 1)
  const w = out.wallets[0]
  assert.equal(w.name, 'Bitcoin wallet')
  assert.equal(w.network, 'bitcoin')
  assert.equal(w.lastSyncedAt, null)
  assert.deepEqual(w.snapshot.balance, { confirmed: 5, pending: 0, immature: 0, total: 0 })
  assert.deepEqual(w.snapshot.nextReceive, { address: '', index: 0 })
  assert.equal(w.snapshot.utxos.length, 1)
  assert.equal(w.snapshot.utxos[0].outpoint, 'o:1')
  assert.equal(w.snapshot.utxos[0].keychain, 'external')
  assert.deepEqual(w.snapshot.txs, [])
  assert.deepEqual(w.snapshot.reused, [])
  assert.deepEqual(w.labels, [{ type: 'tx', ref: 'a', label: 'ok' }])
  assert.equal(w.broadcasts.length, 1)
  assert.equal(w.broadcasts[0].txid, 'b'.repeat(64))
  assert.equal(w.broadcasts[0].feeSats, 500)
  assert.deepEqual(w.broadcasts[0].outputs.map((o) => [o.vout, o.role, o.amountSats]), [[0, 'recipient', 9000], [1, 'change', 500]])
})

test('emptyBitcoinState and normalizeBitcoinWallet are fresh and null-safe', () => {
  const a = emptyBitcoinState()
  const b = emptyBitcoinState()
  assert.deepEqual(a, { wallets: [] })
  assert.notEqual(a, b)
  assert.equal(normalizeBitcoinWallet(null), null)
  assert.equal(normalizeBitcoinWallet([]), null)
  assert.equal(normalizeBitcoinWallet({ id: 'w' }).snapshot, null)
})

test('unrelated/invalid documents are left alone by migrateStateDocument', () => {
  const v3 = { version: 3, accounts: [] }
  assert.equal(migrateStateDocument(v3), v3)
  assert.equal(v3.version, 3)
  assert.equal(migrateStateDocument(null), null)
})
