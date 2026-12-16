import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mergeLinked, removeInstitution, validateSync } from '../server/linked.mjs'
import { bankStatuses, disconnectBank } from '../server/banks.mjs'
import { connectedBankIds } from '../scripts/bank-sync/providers/index.mjs'

const acct = (id, inst, balance = 10) => ({ id, institution: inst, institutionId: inst, name: id, class: 'cash', type: 'depository', subtype: 'checking', mask: '', currency: 'CAD', balance, available: null, limitEstimate: null, apr: null, nextPaymentDue: null, minimumPayment: null })
const tx = (id, accountId, date, pending = false) => ({ id, accountId, class: 'cash', date, amount: 5, direction: 'out', name: id, merchant: id, description: id, pending, category: { primary: 'x', detailed: 'x', confidence: 'low' } })
const payload = (inst, accounts, transactions, scope = 'institution', removedTransactionIds = []) => ({
  format: 'levels-linked-v1', source: `test ${inst}`, scope, syncedAt: '2026-12-08T12:00:00.000Z', windowFrom: '2026-09-09', windowTo: '2026-12-08',
  institutions: [{ id: inst, institutionId: inst, name: inst, status: 'ok', updatedAt: '2026-12-08T12:00:00.000Z' }], accounts, holdings: [], investmentTransactions: [], transactions,
  ...(removedTransactionIds.length ? { removedTransactionIds } : {}),
})

test('per-bank sync keeps the other banks and only replaces its own accounts', () => {
  const koho = payload('koho', [acct('k1', 'koho', 100)], [tx('kt1', 'k1', '2026-12-01'), tx('kp', 'k1', '2026-12-07', true)])
  assert.equal(validateSync(koho), null)
  let s = mergeLinked(null, koho)
  const rbc = payload('rbc', [acct('r1', 'rbc', 50), acct('r2', 'rbc', 60)], [tx('rt1', 'r1', '2026-12-02'), tx('rp', 'r2', '2026-12-07', true)])
  s = mergeLinked(s, rbc)
  assert.deepEqual(s.accounts.map((a) => a.id).sort(), ['k1', 'r1', 'r2'])
  assert.deepEqual(s.institutions.map((i) => i.id).sort(), ['koho', 'rbc'])
  // RBC syncs again: r2 is gone, its pending item is dropped; KOHO's pending item stays.
  s = mergeLinked(s, payload('rbc', [acct('r1', 'rbc', 55)], [tx('rt1', 'r1', '2026-12-02')]))
  assert.deepEqual(s.accounts.map((a) => a.id).sort(), ['k1', 'r1'])
  assert.equal(s.accounts.find((a) => a.id === 'r1').balance, 55)
  const ids = s.transactions.map((t) => t.id).sort()
  assert.deepEqual(ids, ['kp', 'kt1', 'rt1'])
  assert.equal(s.history.at(-1).bank, 'rbc')
})

test('payloads without scope still replace everything (Finance connector snapshots)', () => {
  let s = mergeLinked(null, payload('koho', [acct('k1', 'koho')], []))
  s = mergeLinked(s, payload('plaid-x', [acct('p1', 'plaid-x')], [], null))
  assert.deepEqual(s.accounts.map((a) => a.id), ['p1'])
  assert.deepEqual(s.institutions.map((i) => i.id), ['plaid-x'])
})

test('removeInstitution drops one bank and its transactions only', () => {
  let s = mergeLinked(null, payload('koho', [acct('k1', 'koho')], [tx('kt1', 'k1', '2026-12-01')]))
  s = mergeLinked(s, payload('td', [acct('t1', 'td')], [tx('tt1', 't1', '2026-12-01')]))
  const r = removeInstitution(s, 'td')
  assert.equal(r.removedAccounts, 1)
  assert.equal(r.removedTransactions, 1)
  assert.deepEqual(r.linked.accounts.map((a) => a.id), ['k1'])
  assert.deepEqual(r.linked.transactions.map((t) => t.id), ['kt1'])
  assert.deepEqual(r.linked.institutions.map((i) => i.id), ['koho'])
})

test('mergeLinked removes transactions listed in removedTransactionIds', () => {
  let s = mergeLinked(null, payload('plaid', [acct('p1', 'plaid', 100)], [tx('pt1', 'p1', '2026-12-01'), tx('pt2', 'p1', '2026-12-02')]))
  s = mergeLinked(s, payload('plaid', [acct('p1', 'plaid', 100)], [tx('pt1', 'p1', '2026-12-01')], 'institution', ['pt2']))
  assert.equal(s.transactions.length, 1)
  assert.equal(s.transactions[0].id, 'pt1')
  assert.equal(s.history.at(-1).removed, 1)
})

function fakeRoot() {
  const root = mkdtempSync(path.join(tmpdir(), 'levels-banks-'))
  mkdirSync(path.join(root, 'data', 'bank-sync'), { recursive: true })
  mkdirSync(path.join(root, 'data', 'bank-browser'), { recursive: true })
  return root
}

test('bank list state, connected banks, and disconnect (temp folder, no real data)', () => {
  const root = fakeRoot()
  try {
    // Legacy flat KOHO profile, plus a learned TD profile.
    mkdirSync(path.join(root, 'data', 'bank-browser', 'Default'))
    writeFileSync(path.join(root, 'data', 'bank-browser', 'Local State'), '{}')
    mkdirSync(path.join(root, 'data', 'bank-browser', 'td'))
    writeFileSync(path.join(root, 'data', 'bank-sync', 'td-selectors.json'), '{}')
    writeFileSync(path.join(root, 'data', 'bank-sync', 'koho-selectors.json'), '{}')
    writeFileSync(path.join(root, 'data', 'bank-sync', 'status-td.json'), JSON.stringify({ at: '2026-12-08T10:00:00Z', ok: false, code: 'NEEDS_SIGNIN' }))
    assert.deepEqual(connectedBankIds(root).sort(), ['koho', 'td'])

    const linked = mergeLinked(null, payload('koho', [acct('k1', 'koho')], []))
    const list = bankStatuses({ root, linked })
    const koho = list.find((b) => b.id === 'koho')
    const td = list.find((b) => b.id === 'td')
    assert.equal(koho.connected, true)
    assert.equal(koho.accounts, 1)
    assert.equal(koho.beta, false)
    assert.equal(td.needsSignIn, true)
    assert.equal(td.beta, true)
    assert.equal(td.status, 'beta, untested')
    assert.equal(list.find((b) => b.id === 'rbc').connected, false)

    const out = disconnectBank('td', { root })
    assert.equal(out.ok, true)
    assert.equal(existsSync(path.join(root, 'data', 'bank-browser', 'td')), false)
    assert.equal(existsSync(path.join(root, 'data', 'bank-sync', 'td-selectors.json')), false)
    assert.equal(existsSync(path.join(root, 'data', 'bank-sync', 'status-td.json')), false)

    // KOHO's flat profile is emptied, but another bank's sub-profile survives; the hand-tuned selectors stay.
    mkdirSync(path.join(root, 'data', 'bank-browser', 'rbc'))
    disconnectBank('koho', { root })
    assert.equal(existsSync(path.join(root, 'data', 'bank-browser', 'Default')), false)
    assert.equal(existsSync(path.join(root, 'data', 'bank-browser', 'Local State')), false)
    assert.equal(existsSync(path.join(root, 'data', 'bank-browser', 'rbc')), true)
    assert.equal(existsSync(path.join(root, 'data', 'bank-sync', 'koho-selectors.json')), true)

    assert.equal(disconnectBank('../etc', { root }).ok, false)
    assert.equal(disconnectBank('nope', { root }).ok, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
