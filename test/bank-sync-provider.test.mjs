import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { getProvider, listProviders, parseBankArg, resolveProfileDir, safeBankId } from '../scripts/bank-sync/providers/index.mjs'
import koho, * as kohoModule from '../scripts/bank-sync/providers/koho.mjs'
import * as kohoShim from '../scripts/bank-sync/koho.mjs'

const INTERFACE = ['isLoggedIn', 'listAccounts', 'readBalance', 'readTransactions', 'ensureLogin', 'withLastKnownBalances', 'dedupeTransactions', 'buildPayload']

test('every registered provider exposes the standard provider interface', () => {
  assert.ok(listProviders().length >= 1)
  for (const p of listProviders()) {
    assert.equal(typeof p.id, 'string', 'id')
    assert.equal(typeof p.name, 'string', `${p.id} name`)
    if (p.loginUrl) assert.match(p.loginUrl, /^https:\/\//, `${p.id} loginUrl`)
    for (const fn of INTERFACE) assert.equal(typeof p[fn], 'function', `${p.id}.${fn}`)
  }
})

test('KOHO provider keeps its id, name and login URL, and the old import path still works', () => {
  assert.equal(koho.id, 'koho')
  assert.equal(koho.name, 'Koho')
  assert.equal(koho.loginUrl, 'https://web.koho.ca/transactions')
  assert.equal(getProvider('koho'), koho)
  assert.equal(getProvider('KOHO'), koho)
  assert.equal(getProvider('unknown-bank'), null)
  assert.equal(getProvider('__proto__'), null)
  assert.equal(kohoShim.default, koho)
  assert.equal(kohoShim.parseKohoAmount, kohoModule.parseKohoAmount)
})

test('KOHO isLoggedIn requires signed-in page content, not just the web.koho.ca URL', async () => {
  const makePage = ({ url, rowCount = 0, navCount = 0, passwordCount = 0, loggedInVisible = false }) => ({
    url: () => url,
    locator: (sel) => ({
      count: async () => {
        if (sel.includes('password')) return passwordCount
        if (sel.includes('/savings')) return navCount
        if (sel === 'button.row') return rowCount
        return 0
      },
      first: () => ({ isVisible: async () => loggedInVisible }),
    }),
  })
  const sel = { transactions: { row: 'button.row' }, login: { loggedIn: '[data-testid="home"]' } }
  assert.equal(await kohoModule.isLoggedIn(makePage({ url: 'https://web.koho.ca/transactions' }), sel), false)
  assert.equal(await kohoModule.isLoggedIn(makePage({ url: 'https://login.koho.ca/u/login', navCount: 2 }), sel), false)
  assert.equal(await kohoModule.isLoggedIn(makePage({ url: 'https://web.koho.ca/transactions', navCount: 2, passwordCount: 1 }), sel), false)
  assert.equal(await kohoModule.isLoggedIn(makePage({ url: 'https://web.koho.ca/transactions', navCount: 2 }), sel), true)
  assert.equal(await kohoModule.isLoggedIn(makePage({ url: 'https://web.koho.ca/savings', rowCount: 3 }), sel), true)
})

test('parseBankArg defaults to koho and handles --bank cleanly', () => {
  assert.equal(parseBankArg([]), 'koho')
  assert.equal(parseBankArg(['--dry-run', '--headed']), 'koho')
  assert.equal(parseBankArg(['--bank', 'TD', '--dry-run']), 'td')
  assert.equal(parseBankArg(['--bank', '--dry-run']), 'koho')
})

test('safeBankId refuses anything that is not a plain slug', () => {
  assert.equal(safeBankId('koho'), 'koho')
  assert.equal(safeBankId('eq-bank'), 'eq-bank')
  assert.equal(safeBankId('../data'), null)
  assert.equal(safeBankId(''), null)
  assert.equal(safeBankId('a/b'), null)
})

test('resolveProfileDir: one folder per bank, KOHO keeps its legacy flat profile', () => {
  const root = '/fake/levels'
  const base = path.join(root, 'data', 'bank-browser')
  const none = () => false
  assert.equal(resolveProfileDir(root, 'koho', none), path.join(base, 'koho'))
  assert.equal(resolveProfileDir(root, 'td', none), path.join(base, 'td'))
  const legacy = (p) => p === path.join(base, 'Default')
  assert.equal(resolveProfileDir(root, 'koho', legacy), base)
  assert.equal(resolveProfileDir(root, 'td', legacy), path.join(base, 'td'))
  const both = (p) => p === path.join(base, 'Default') || p === path.join(base, 'koho')
  assert.equal(resolveProfileDir(root, 'koho', both), path.join(base, 'koho'))
  assert.equal(resolveProfileDir(root, '../../etc', none), path.join(base, 'koho'))
})

test('the Canadian bank list: real names, https login URLs on the bank\'s own domains, all beta/untested', async () => {
  const { BANKS } = await import('../scripts/bank-sync/providers/banks.mjs')
  const { providerSummaries } = await import('../scripts/bank-sync/providers/index.mjs')
  const want = ['rbc', 'td', 'desjardins', 'bmo', 'scotiabank', 'cibc', 'nbc', 'tangerine', 'simplii', 'eqbank', 'wealthsimple']
  assert.deepEqual(BANKS.map((b) => b.id), want)
  for (const b of BANKS) {
    const host = new URL(b.loginUrl).hostname
    assert.ok(b.hosts.some((h) => host === h || host.endsWith(`.${h}`)), `${b.id} login URL is on its own domain`)
    assert.ok(b.loginUrlSource, `${b.id} says where its URL comes from`)
    const p = getProvider(b.id)
    assert.equal(p.beta, true)
    assert.equal(p.tuned, false)
    assert.equal(p.status, 'beta, untested')
  }
  const summary = providerSummaries()
  assert.equal(summary.find((s) => s.id === 'koho').status, 'supported')
  // 11 Canadian banks + Plaid + direct-login (beta, untested)
  assert.equal(summary.filter((s) => s.status === 'beta, untested').length, want.length + 2)
})
