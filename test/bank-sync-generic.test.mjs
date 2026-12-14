/**
 * Generic auto-connect against FAKE saved bank pages (test/fixtures/banks/, made-up data).
 * The browser tests run Playwright Chromium fully offline: every request is answered
 * from the fixture folder by page routing, anything else is aborted. No real bank
 * site is opened. They skip themselves when Chromium is not installed.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decideDateOrder, findDate, findMoney, parseMoney } from '../scripts/bank-sync/generic/parse.mjs'
import { accountClassOf, decideSignRule, isSafeAccountLink, signedCents } from '../scripts/bank-sync/generic/learn.mjs'
import { hostMatches, makeGenericProvider, signedIn } from '../scripts/bank-sync/providers/generic.mjs'
import { isCanonical } from '../scripts/bank-sync/model.mjs'
import { setReporter } from '../scripts/bank-sync/progress.mjs'

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'banks')
setReporter(() => {})
const FAST = { helpAccounts: 0, helpTransactions: 0, settleExtra: 50, learnExtra: 50, idle: 500 }

/* ---------- pure parsing ---------- */

test('findMoney reads English and French Canadian amounts', () => {
  const one = (s, o) => findMoney(s, o).map((m) => [m.cents, m.sign])
  assert.deepEqual(one('$1,234.56'), [[123456, null]])
  assert.deepEqual(one('-$12.34'), [[1234, '-']])
  assert.deepEqual(one('$-12.34'), [[1234, '-']])
  assert.deepEqual(one('+$12.34'), [[1234, '+']])
  assert.deepEqual(one('($5.00)'), [[500, '-']])
  assert.deepEqual(one('−$3.50'), [[350, '-']])
  assert.deepEqual(one('1 234,56 $'), [[123456, null]])
  assert.deepEqual(one('1\u00a0234,56\u00a0$'), [[123456, null]])
  assert.deepEqual(one('1\u202f234,56 $'), [[123456, null]])
  assert.deepEqual(one('-1 234,56 $'), [[123456, '-']])
  assert.deepEqual(one('+1 250,00 $'), [[125000, '+']])
  assert.deepEqual(one('Solde 2 500,00 $ disponible'), [[250000, null]])
  assert.deepEqual(one('4.75', { bare: true }), [[475, null]])
  assert.deepEqual(one('1,850.00', { bare: true }), [[185000, null]])
  assert.deepEqual(one('nothing here'), [])
  assert.equal(parseMoney('12.34'), null, 'bare numbers are money only in a known amount column')
  assert.deepEqual(parseMoney('12.34 CR', { bare: true }), { cents: 1234, sign: '+' })
})

test('findDate reads English, French, ISO, numeric and relative dates', () => {
  const now = new Date('2026-12-08T12:00:00')
  const d = (s, o = {}) => findDate(s, { now, ...o })?.iso ?? null
  assert.equal(d('2026-12-05'), '2026-12-05')
  assert.equal(d('Dec 05, 2026'), '2026-12-05')
  assert.equal(d('December 5 2026'), '2026-12-05')
  assert.equal(d('5 déc. 2026'), '2026-12-05')
  assert.equal(d('1er décembre 2026'), '2026-12-01')
  assert.equal(d('4:44 PM • Nov 26 • Food'), '2026-11-26')
  assert.equal(d('30 nov.'), '2026-11-30')
  assert.equal(d('Dec 30', { now: new Date('2027-01-05T12:00:00') }), '2026-12-30')
  assert.equal(d('13/11/2026'), '2026-11-13')
  assert.equal(d('11/13/2026', { order: 'MDY' }), '2026-11-13')
  assert.equal(d('Today'), '2026-12-08')
  assert.equal(d("Aujourd'hui"), '2026-12-08')
  assert.equal(d('Hier'), '2026-12-07')
  assert.equal(d('Sec 12 nothing'), null)
  assert.equal(d('31/02/2026'), null)
})

test('decideDateOrder proves DMY/MDY from the page, else flags it uncertain', () => {
  assert.deepEqual(decideDateOrder(['13/11/2026', '02/11/2026']), { order: 'DMY', uncertain: false })
  assert.deepEqual(decideDateOrder(['11/13/2026']), { order: 'MDY', uncertain: false })
  assert.deepEqual(decideDateOrder(['02/11/2026'], 'fr-CA'), { order: 'DMY', uncertain: true })
})

test('sign rules: columns, plus-is-in, minus-is-out, hints, unsigned', () => {
  assert.equal(decideSignRule([], { debit: 2 }).signRule, 'columns')
  assert.equal(decideSignRule([{ sign: '+' }, { sign: null }]).signRule, 'plus-is-in')
  assert.equal(decideSignRule([{ sign: '-' }, { sign: null }]).signRule, 'minus-is-out')
  assert.equal(decideSignRule([{ sign: null, hint: '-' }]).signRule, 'hints')
  assert.deepEqual(decideSignRule([{ sign: null }]), { signRule: 'unsigned', signUncertain: true })
  assert.equal(signedCents({ cents: 450, sign: null }, 'plus-is-in'), -450)
  assert.equal(signedCents({ cents: 1234, sign: '+' }, 'plus-is-in'), 1234)
  assert.equal(signedCents({ cents: 1000, sign: null }, 'minus-is-out'), 1000)
  assert.equal(signedCents({ cents: 4500, sign: null }, 'minus-is-out', { liability: true }), -4500, 'card purchase is money out')
  assert.equal(signedCents({ cents: 20000, sign: '-' }, 'minus-is-out', { liability: true }), 20000, 'card payment is money in')
})

test('signedIn needs the bank host, no password field, and signed-in content', () => {
  const hosts = ['td.com']
  assert.equal(hostMatches('easyweb.td.com', hosts), true)
  assert.equal(hostMatches('td.com.evil.example', hosts), false)
  assert.equal(signedIn({ host: 'easyweb.td.com', path: '/waw/ezw/webbanking', passwordVisible: false, hasLogout: true, rows: 0 }, hosts), true)
  assert.equal(signedIn({ host: 'easyweb.td.com', path: '/', passwordVisible: true, hasLogout: true, rows: 3 }, hosts), false)
  assert.equal(signedIn({ host: 'easyweb.td.com', path: '/', passwordVisible: false, hasLogout: false, rows: 0 }, hosts), false, 'URL alone is not proof')
  assert.equal(signedIn({ host: 'easyweb.td.com', path: '/login', passwordVisible: false, hasLogout: true, rows: 0 }, hosts), false)
  assert.equal(signedIn({ host: 'phish.example', path: '/', passwordVisible: false, hasLogout: true, rows: 5 }, hosts), false)
})

test('only plain account links are ever clicked', () => {
  assert.equal(isSafeAccountLink({ href: 'https://b.test/accounts/1', linkText: 'Everyday Chequing' }), true)
  assert.equal(isSafeAccountLink({ href: 'https://b.test/transfer?from=1', linkText: 'Chequing' }), false)
  assert.equal(isSafeAccountLink({ href: 'https://b.test/accounts/1', linkText: 'Pay bills' }), false)
  assert.equal(isSafeAccountLink({ href: 'https://b.test/x', linkText: 'Send an e-Transfer' }), false)
  assert.equal(isSafeAccountLink({ href: '', linkText: 'Chequing' }), false)
  assert.equal(accountClassOf('Maple Visa Card').cls, 'liability')
  assert.equal(accountClassOf('Compte épargne').subtype, 'savings')
  assert.equal(accountClassOf('TFSA').cls, 'investment')
})

/* ---------- browser: full auto-connect against fake pages ---------- */

let chromium = null
try {
  ;({ chromium } = await import('playwright'))
} catch {
  chromium = null
}

async function launch() {
  if (!chromium) return null
  try {
    return await chromium.launch({ headless: true })
  } catch {
    return null
  }
}

const SITES = {
  'maple.test': { '/accounts': 'maple/accounts.html', '/accounts/chequing': 'maple/chequing.html', '/accounts/savings': 'maple/savings.html', '/accounts/visa': 'maple/visa.html', '/login': 'login.html' },
  'fleurdelys.test': { '/sommaire': 'fleurdelys/comptes.html', '/compte/cheques': 'fleurdelys/cheques.html', '/compte/epargne': 'fleurdelys/epargne.html' },
  'spa.test': { '/home': 'spa/home.html', '/accounts/spend': 'spa/spend.html', '/accounts/save': 'spa/save.html' },
  'grid.test': { '/overview': 'grid/overview.html', '/acct/1': 'grid/acct1.html' },
}

async function fakeContext(browser, overrides = {}) {
  const context = await browser.newContext()
  await context.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    const file = overrides[u.host + u.pathname] ?? SITES[u.host]?.[u.pathname]
    if (u.protocol !== 'https:' || !file) return route.abort()
    const body = file.startsWith('<') ? file : readFileSync(path.join(FIX, file), 'utf8')
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body })
  })
  return context
}

async function fullSync(provider, page, { headed }) {
  await provider.ensureLogin(page, { headed, waitMs: 1_000 })
  const { accounts, txOnly, skipped } = await provider.listAccounts(page)
  const txs = {}
  for (const a of [...accounts, ...txOnly]) {
    const { transactions, skipped: s } = await provider.readTransactions(page, a, { since: '2026-01-01' })
    txs[a.name] = { transactions, skipped: s }
  }
  return { accounts, txOnly, skipped, txs }
}

function tmpRoot() {
  return mkdtempSync(path.join(tmpdir(), 'levels-autoconnect-'))
}

function assertLearnedFileIsSafe(file) {
  assert.ok(existsSync(file), 'learned selectors saved')
  assert.equal(statSync(file).mode & 0o777, 0o600, 'chmod 600')
  const text = readFileSync(file, 'utf8')
  assert.doesNotMatch(text, /\d+[.,]\d{2}\s?\$|\$\s?\d/, 'no amounts in the learned file')
  assert.doesNotMatch(text, /"(password|pin|otp|code)"\s*:/i, 'no credential fields')
}

const browser = await launch()
const browserTest = (name, fn) => test(name, { skip: browser ? false : 'Playwright Chromium not installed', timeout: 120_000 }, fn)
test.after(async () => {
  await browser?.close()
})

browserTest('maple (English tables, separate withdrawal/deposit columns, a credit card page)', async () => {
  const root = tmpRoot()
  try {
    const meta = { id: 'maple', name: 'Maple Fake Bank', loginUrl: 'https://maple.test/login', hosts: ['maple.test'] }
    const context = await fakeContext(browser)
    const page = await context.newPage()
    await page.goto('https://maple.test/login')
    const p1 = makeGenericProvider(meta, { root, waits: FAST })
    assert.equal(await p1.isLoggedIn(page), false, 'login page is not signed in')
    await page.goto('https://maple.test/accounts')
    const r = await fullSync(p1, page, { headed: true })
    assert.deepEqual(r.accounts.map((a) => [a.name, a.mask, a.balance, a.class]), [
      ['Everyday Chequing', '1234', 2345.67, 'cash'],
      ['High Interest Savings', '5678', 10000, 'cash'],
      ['Maple Visa Card', '9012', 456.78, 'liability'],
    ])
    const chq = r.txs['Everyday Chequing'].transactions
    assert.deepEqual(chq.map((t) => [t.date, t.rawDescription, t.amountCents]), [
      ['2026-12-05', 'TIM HORTONS #0042', -475],
      ['2026-12-03', 'E-TRANSFER SENT J DOE', -5000],
      ['2026-12-01', 'PAYROLL ACME CORP', 185000],
      ['2026-11-28', 'HYDRO FAKE BILL PAYMENT', -12010],
    ])
    assert.ok(chq.every(isCanonical))
    assert.equal(chq[2].category.primary, 'INCOME')
    assert.deepEqual(r.txs['High Interest Savings'].transactions.map((t) => t.amountCents), [1234])
    assert.deepEqual(r.txs['Maple Visa Card'].transactions.map((t) => [t.rawDescription, t.amountCents]), [
      ['FAKE GROCER 123', -4500],
      ['PAYMENT - THANK YOU', 20000],
    ])
    const file = path.join(root, 'data', 'bank-sync', 'maple-selectors.json')
    assertLearnedFileIsSafe(file)

    // Later sync: headless, reuses what was learned, same result.
    const p2 = makeGenericProvider(meta, { root, waits: FAST })
    await page.goto('https://maple.test/accounts')
    const again = await fullSync(p2, page, { headed: false })
    assert.deepEqual(again.accounts.map((a) => a.id), r.accounts.map((a) => a.id))
    assert.deepEqual(again.txs['Everyday Chequing'].transactions.map((t) => t.id), chq.map((t) => t.id), 'stable ids')
    await context.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

browserTest('fleurdelys (French cards and lists, "1 234,56 $", hidden mobile duplicate ignored)', async () => {
  const root = tmpRoot()
  try {
    const meta = { id: 'fleurdelys', name: 'Caisse Fleurdelys', loginUrl: 'https://fleurdelys.test/sommaire', hosts: ['fleurdelys.test'] }
    const context = await fakeContext(browser)
    const page = await context.newPage()
    await page.goto('https://fleurdelys.test/sommaire')
    const r = await fullSync(makeGenericProvider(meta, { root, waits: FAST }), page, { headed: true })
    assert.deepEqual(r.accounts.map((a) => [a.name, a.mask, a.balance, a.subtype]), [
      ['Compte chèques', '4321', 2345.67, 'checking'],
      ['Compte épargne', '8765', 15000, 'savings'],
    ])
    assert.deepEqual(r.txs['Compte chèques'].transactions.map((t) => [t.date, t.rawDescription, t.amountCents]), [
      ['2026-12-05', 'Épicerie Metro', -4567],
      ['2026-12-04', 'Vidéotron', -8999],
      ['2026-12-01', 'Virement Interac reçu', 125000],
    ])
    assert.equal(r.txs['Compte chèques'].transactions[2].category.primary, 'TRANSFER_IN')
    assert.deepEqual(r.txs['Compte épargne'].transactions.map((t) => t.amountCents), [321, -10000])
    assertLearnedFileIsSafe(path.join(root, 'data', 'bank-sync', 'fleurdelys-selectors.json'))
    await context.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

browserTest('spa (hashed classes, data-testid, KOHO-style signs and dates without a year)', async () => {
  const root = tmpRoot()
  try {
    const meta = { id: 'spa', name: 'Fake Neo Bank', loginUrl: 'https://spa.test/home', hosts: ['spa.test'] }
    const context = await fakeContext(browser)
    const page = await context.newPage()
    await page.goto('https://spa.test/home')
    const r = await fullSync(makeGenericProvider(meta, { root, waits: FAST }), page, { headed: true })
    assert.deepEqual(r.accounts.map((a) => [a.name, a.balance]), [
      ['Spending', 1234.56],
      ['Savings goal', 500],
    ])
    const spend = r.txs.Spending.transactions
    assert.deepEqual(spend.map((t) => [t.rawDescription.split(' · ')[0], t.amountCents]), [
      ['Coffee Shop Downtown', -450],
      ['Refund Fake Store', 1234],
      ['Streaming Service', -1599],
    ])
    assert.match(spend[0].date, /^\d{4}-11-26$/)
    assert.deepEqual(r.txs['Savings goal'].transactions.map((t) => t.amountCents), [10000])
    await context.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

browserTest('grid (ARIA rows, DD/MM/YYYY proven by a day above 12, signed Amount column)', async () => {
  const root = tmpRoot()
  try {
    const meta = { id: 'grid', name: 'Grid Fake Credit Union', loginUrl: 'https://grid.test/overview', hosts: ['grid.test'] }
    const context = await fakeContext(browser)
    const page = await context.newPage()
    await page.goto('https://grid.test/overview')
    const r = await fullSync(makeGenericProvider(meta, { root, waits: FAST }), page, { headed: true })
    assert.deepEqual(r.accounts.map((a) => [a.name, a.mask, a.balance]), [['Member Chequing', '7788', 1000]])
    assert.deepEqual(r.txs['Member Chequing'].transactions.map((t) => [t.date, t.rawDescription, t.amountCents]), [
      ['2026-11-13', 'FAKE GROCERY STORE', -2345],
      ['2026-11-02', 'REFUND FAKE SHOP', 1000],
      ['2026-11-01', 'PENDING FAKE CAFE', -310],
    ])
    const learned = JSON.parse(readFileSync(path.join(root, 'data', 'bank-sync', 'grid-selectors.json'), 'utf8'))
    assert.equal(learned.transactions.dateOrder, 'DMY')
    assert.equal(learned.transactions.dateOrderUncertain, false)
    await context.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

browserTest('session expiry and changed pages: headless stops with "sign in again", the next sign-in re-learns', async () => {
  const root = tmpRoot()
  try {
    const meta = { id: 'maple', name: 'Maple Fake Bank', loginUrl: 'https://maple.test/login', hosts: ['maple.test'] }
    const context = await fakeContext(browser)
    const page = await context.newPage()
    await page.goto('https://maple.test/accounts')
    await fullSync(makeGenericProvider(meta, { root, waits: FAST }), page, { headed: true })

    // 1. Session expired: the bank shows its login page. Headless fails fast with NEEDS_SIGNIN.
    await page.goto('https://maple.test/login')
    await assert.rejects(makeGenericProvider(meta, { root, waits: FAST }).ensureLogin(page, { headed: false }), (err) => String(err.message).startsWith('NEEDS_SIGNIN'))

    // 2. Not connected yet: headless refuses instead of guessing.
    const fresh = tmpRoot()
    await page.goto('https://maple.test/accounts')
    const unlearned = makeGenericProvider(meta, { root: fresh, waits: FAST })
    await unlearned.ensureLogin(page, { headed: false })
    await assert.rejects(unlearned.listAccounts(page), (err) => String(err.message).startsWith('NEEDS_SIGNIN') && err.reason === 'not-learned')
    rmSync(fresh, { recursive: true, force: true })

    // 3. The bank redesigned its accounts page: the saved selectors stop matching.
    const html = readFileSync(path.join(FIX, 'maple/accounts.html'), 'utf8').replace(/id="accounts-summary"/, 'id="acct-list-v2"').replace(/class="acct-row"/g, 'class="account-line"')
    const changed = await fakeContext(browser, { 'maple.test/accounts': html })
    const p2 = await changed.newPage()
    await p2.goto('https://maple.test/accounts')
    const headless = makeGenericProvider(meta, { root, waits: FAST })
    await headless.ensureLogin(p2, { headed: false })
    await assert.rejects(headless.listAccounts(p2), (err) => String(err.message).startsWith('NEEDS_SIGNIN') && err.reason === 'relearn')
    const relearn = makeGenericProvider(meta, { root, waits: FAST })
    const r = await fullSync(relearn, p2, { headed: true })
    assert.equal(r.accounts.length, 3)
    assert.equal(r.txs['Everyday Chequing'].transactions.length, 4)
    const learned = JSON.parse(readFileSync(path.join(root, 'data', 'bank-sync', 'maple-selectors.json'), 'utf8'))
    assert.match(learned.accounts.row, /acct-list-v2|account-line/)
    await changed.close()
    await context.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
