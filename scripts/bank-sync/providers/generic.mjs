/**
 * Generic auto-connect provider (BETA, UNTESTED against real bank sites).
 *
 * Works for any bank without bank-specific code:
 * 1. The bank's real login page opens in a visible window. The user signs in by
 *    hand, including 2FA — unless a login was saved in the macOS Keychain, in
 *    which case Levels autofills it and asks for any 2FA code in its own UI.
 * 2. Once signed in (a sign-out control is visible and no password field is), the
 *    window is minimized and Levels learns the bank's pages by itself: the accounts
 *    list (repeated rows/cards with a name and a balance), then, by opening the
 *    first account, the transaction rows (date + description + amount, in tables or
 *    lists, English or French formats such as "1 234,56 $").
 * 3. What it learned (CSS selectors, column positions, sign and date rules — no
 *    amounts, no account numbers beyond the last 4 digits the bank already shows)
 *    is saved to data/bank-sync/<id>-selectors.json (chmod 600) and reused headless
 *    on later syncs.
 * 4. If the learned selectors stop matching, a headless sync stops with a
 *    "sign in again" state and the next sign-in re-learns the pages.
 *
 * Navigation is read-only: the only thing it ever clicks is the link of an account
 * row in the accounts list, and links whose text or URL mention transfers, payments,
 * e-transfers, deposits, closing, applying or signing out are refused.
 */
import path from 'path'
import { existsSync, unlinkSync } from 'fs'
import { fileURLToPath } from 'url'
import { atomicWriteJson, readJsonFile } from '../shared.mjs'
import { dedupeById, makeTransaction } from '../model.mjs'
import { report } from '../progress.mjs'
import { restoreWindow, scrollToLoad, settle } from '../browser.mjs'
import { pageSignals, pageSnapshot } from '../generic/snapshot.mjs'
import { isSafeAccountLink, learnAccounts, learnTransactions, readAccountItem, readTxItem, signedCents, toLinkedAccount } from '../generic/learn.mjs'
import { tryKeychainSignIn } from '../keychain-login.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const LEARNED_VERSION = 1
const LOGIN_PATH = /log-?in|sign-?in|sign-?on|logon|connexion|identification|authenticat|identifiant/i

export function learnedFileFor(bankId, root = ROOT) {
  return path.join(root, 'data', 'bank-sync', `${bankId}-selectors.json`)
}

export class NeedsSignIn extends Error {
  constructor(message, reason = 'expired') {
    super(`NEEDS_SIGNIN: ${message}`)
    this.reason = reason
  }
}

export function hostMatches(host, hosts) {
  const h = String(host ?? '').toLowerCase()
  return (hosts ?? []).some((d) => h === d || h.endsWith(`.${d}`))
}

/** Pure decision used by isLoggedIn (tested): signed-in content, never just the URL. */
export function signedIn(signals, hosts) {
  if (!signals || !hostMatches(signals.host, hosts)) return false
  if (signals.passwordVisible) return false
  if (signals.rows > 0) return true
  return !!signals.hasLogout && !LOGIN_PATH.test(signals.path ?? '')
}

export function isLearnedValid(learned, bankId) {
  return !!learned && learned.version === LEARNED_VERSION && learned.bank === bankId && typeof learned.accounts?.row === 'string' && !!learned.accounts.row
}

/** Same rule as KOHO: an account whose balance is unreadable keeps its last known balance. */
export function withLastKnownBalancesGeneric(accounts, txOnly, storedAccounts = []) {
  const storedById = new Map((storedAccounts ?? []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]))
  const out = [...accounts]
  const carried = []
  const omitted = []
  for (const t of txOnly ?? []) {
    const prev = storedById.get(t.id)
    if (prev && typeof prev.balance === 'number') {
      out.push({ ...t.account, balance: prev.balance, available: prev.available ?? prev.balance })
      carried.push(t.id)
    } else omitted.push(t.id)
  }
  return { accounts: out, carried, omitted }
}

/**
 * @param meta {id, name, loginUrl, hosts: ['td.com'], loginUrlSource, note}
 * @param options {root} for tests
 */
export function makeGenericProvider(meta, { root = ROOT, waits = {} } = {}) {
  // Timings (ms). Tests shorten them; real runs keep the defaults.
  const W = { helpAccounts: 300_000, helpTransactions: 180_000, settleExtra: 1_500, learnExtra: 2_500, idle: 8_000, ...waits }
  const settleHere = (page, extra = W.settleExtra) => settle(page, { idleMs: W.idle, extraMs: extra })
  const file = learnedFileFor(meta.id, root)
  const run = { headed: false, learned: undefined, nav: new Map(), relearned: false }
  const SOURCE = `Local bank sync (Playwright, read-only, on this Mac) — ${meta.name} auto-connect (beta)`

  const loadLearned = () => {
    if (run.learned === undefined) {
      const l = readJsonFile(file)
      run.learned = isLearnedValid(l, meta.id) ? l : null
    }
    return run.learned
  }
  const saveLearned = (learned) => {
    run.learned = learned
    atomicWriteJson(file, learned)
  }

  async function snapshot(page, selector) {
    return page.evaluate(pageSnapshot, selector ? { selector } : {})
  }

  async function isLoggedIn(page) {
    try {
      const learned = loadLearned()
      const signals = await page.evaluate(pageSignals, learned?.accounts?.row ?? '')
      return signedIn(signals, meta.hosts)
    } catch {
      return false
    }
  }

  async function ensureLogin(page, { headed = false, waitMs = 600_000 } = {}) {
    run.headed = headed
    for (let i = 0; i < 15; i++) {
      if (await isLoggedIn(page)) return true
      await page.waitForTimeout(1_000)
    }

    // Frictionless resync: autofill from the macOS Keychain (headed or
    // headless), then resolve a 2FA challenge via the Levels UI if one appears.
    const keychain = await tryKeychainSignIn(page, meta.id).catch(() => ({ filled: false, twofa: false }))
    if (keychain.filled || keychain.twofa) await page.waitForTimeout(2_000).catch(() => {})
    if (await isLoggedIn(page)) return true

    if (!headed) throw new NeedsSignIn(`${meta.name} session expired or not signed in — sign in again from Levels (Bank view), including 2FA, or save the login in the macOS Keychain.`)
    report('signing-in', `Sign in to ${meta.name} in the window that opened (including 2FA). Waiting up to 10 minutes…`)
    const start = Date.now()
    let triedTwofa = keychain.twofa
    while (Date.now() - start < waitMs) {
      await page.waitForTimeout(3_000)
      if (await isLoggedIn(page)) return true
      // A 2FA challenge can appear after the manual username/password step.
      if (!triedTwofa) {
        triedTwofa = await tryKeychainSignIn(page, meta.id, { timeoutMs: 120_000 }).then((r) => r.twofa).catch(() => false)
        if (triedTwofa) await page.waitForTimeout(2_000).catch(() => {})
      }
    }
    throw new NeedsSignIn(`still not signed in to ${meta.name} after 10 minutes.`, 'timeout')
  }

  function assertStillSignedIn(signals) {
    if (signals?.passwordVisible) throw new NeedsSignIn(`${meta.name} signed you out during the sync — sign in again.`)
  }

  /** Learn the accounts list, then the transaction rows of the first account. */
  async function learn(page) {
    report('learning', `Learning ${meta.name}'s pages (accounts list)…`)
    await settleHere(page, W.learnExtra)
    let snap = await snapshot(page)
    let acc = learnAccounts(snap)
    if (!acc) {
      // "Ouvrir un compte" matches "compte" but opens the product catalog, not the
      // member's accounts. Prefer Accueil, which is where Desjardins lists them.
      const nav = (snap.nav ?? []).filter((n) => !/ouvrir|open (an? )?account|obtenir|apply|faire un placement/i.test(n.text))
      const ordered = [
        ...nav.filter((n) => /accueil|home|mes comptes|my accounts|sommaire|overview/i.test(n.text)),
        ...nav.filter((n) => /account|compte|summary|aperçu|apercu/i.test(n.text) && !/accueil|home|mes comptes|my accounts|sommaire|overview/i.test(n.text)),
      ]
      const seenHref = new Set()
      for (const link of ordered.filter((n) => (seenHref.has(n.href) ? false : (seenHref.add(n.href), true))).slice(0, 4)) {
        try {
          if (!hostMatches(new URL(link.href).hostname, meta.hosts)) continue
          const here = new URL(page.url())
          const dest = new URL(link.href)
          if (dest.origin === here.origin && dest.pathname === here.pathname) continue
          await page.goto(link.href, { waitUntil: 'domcontentloaded', timeout: 30_000 })
          await settleHere(page, W.learnExtra)
          snap = await snapshot(page)
          acc = learnAccounts(snap)
          if (acc) break
        } catch {
          /* try the next link */
        }
      }
    }
    if (!acc && run.headed) {
      await restoreWindow(page)
      report('needs-help', `Levels couldn't find your ${meta.name} accounts on this page. In the bank window, open the page that lists your accounts — Levels will pick it up (waiting up to 5 minutes).`)
      const start = Date.now()
      while (!acc && Date.now() - start < W.helpAccounts) {
        await page.waitForTimeout(4_000)
        try {
          snap = await snapshot(page)
          acc = learnAccounts(snap)
        } catch {
          acc = null
        }
      }
    }
    if (!acc) throw new Error(`LEARN_FAILED: Levels could not find an accounts list on ${meta.name}'s pages. Nothing was saved.`)
    // The accounts page is revisited by URL only when the URL carries no query string
    // (query strings can hold session tokens); otherwise Levels uses the landing page.
    const here = new URL(page.url())
    const accountsUrl = here.search ? '' : here.origin + here.pathname + (here.hash.startsWith('#/') ? here.hash : '')
    const learned = {
      version: LEARNED_VERSION,
      bank: meta.id,
      learnedAt: new Date().toISOString(),
      note: 'Learned automatically by Levels auto-connect (beta). Selectors and rules only: no amounts, no passwords.',
      accounts: { pageUrl: accountsUrl, row: acc.row, columns: acc.columns },
      transactions: null,
    }
    run.learned = learned
    // Transactions: open the first account that has a safe link.
    const items = (await snapshot(page, acc.row)).groups[0].items
    const firstLinked = items.findIndex((it) => isSafeAccountLink(it))
    report('learning', `Found ${items.length} account(s). Learning the transactions page…`)
    let tx = null
    if (firstLinked >= 0) {
      if (await openAccount(page, acc.row, firstLinked)) {
        await scrollToLoad(page, null, 3)
        tx = learnTransactions(await snapshot(page))
        if (!tx && run.headed) {
          await restoreWindow(page)
          report('needs-help', `Levels couldn't find transactions on this page. In the bank window, open one account's transaction history — Levels will pick it up (waiting up to 3 minutes).`)
          const start = Date.now()
          while (!tx && Date.now() - start < W.helpTransactions) {
            await page.waitForTimeout(4_000)
            try {
              tx = learnTransactions(await snapshot(page))
            } catch {
              tx = null
            }
          }
        }
        await backToAccounts(page)
      }
    } else if (items.length === 1) {
      tx = learnTransactions(await snapshot(page))
      if (tx) tx.samePage = true
    }
    if (tx) {
      const { matched: _m, ...spec } = tx
      learned.transactions = spec
    }
    learned.accountsSeen = items.map((it) => readAccountItem(it, acc)).filter(Boolean).map((a) => ({ name: a.name, mask: a.mask }))
    saveLearned(learned)
    report('learned', `Learned ${meta.name}: ${items.length} account(s), transactions ${tx ? `as a ${tx.layout} (${tx.signRule}${tx.signUncertain ? ', sign uncertain' : ''}${tx.dateOrderUncertain ? ', date order uncertain' : ''})` : 'not found'}. Saved to data/bank-sync/${meta.id}-selectors.json.`)
    return learned
  }

  async function goToAccounts(page) {
    const learned = loadLearned()
    const signals = await page.evaluate(pageSignals, learned.accounts.row).catch(() => null)
    assertStillSignedIn(signals)
    if (signals?.rows > 0) return true
    if (learned.accounts.pageUrl) {
      await page.goto(learned.accounts.pageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await settleHere(page)
      const again = await page.evaluate(pageSignals, learned.accounts.row).catch(() => null)
      assertStillSignedIn(again)
      return (again?.rows ?? 0) > 0
    }
    return false
  }

  async function backToAccounts(page) {
    const learned = loadLearned()
    if (learned?.accounts?.pageUrl) {
      await page.goto(learned.accounts.pageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {})
    } else {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {})
    }
    await settleHere(page)
  }

  /** Click the link of account row #index (only if the link is safe). */
  async function openAccount(page, rowSelector, index) {
    const items = (await snapshot(page, rowSelector)).groups[0].items
    const item = items[index]
    if (!item || !isSafeAccountLink(item)) return false
    const row = page.locator(rowSelector).nth(index)
    const isLink = await row.evaluate((el) => el.tagName === 'A').catch(() => false)
    const target = isLink ? row : row.locator('a[href]').first()
    try {
      await target.click({ timeout: 5_000 })
    } catch {
      return false
    }
    await settleHere(page, W.learnExtra)
    return true
  }

  async function listAccounts(page) {
    let learned = loadLearned()
    if (!learned) {
      if (!run.headed) throw new NeedsSignIn(`${meta.name} is not connected yet — connect it from Levels (Connect a bank).`, 'not-learned')
      learned = await learn(page)
    }
    let found = await goToAccounts(page)
    if (!found && run.headed && !run.relearned) {
      run.relearned = true
      report('learning', `${meta.name}'s pages changed — re-learning them…`)
      learned = await learn(page)
      found = await goToAccounts(page)
    }
    if (!found) throw new NeedsSignIn(`Levels' saved ${meta.name} page layout no longer matches — sign in again so Levels can re-learn it.`, 'relearn')
    report('reading-accounts', `Reading ${meta.name} accounts…`)
    const items = (await snapshot(page, learned.accounts.row)).groups[0].items
    const accounts = []
    const txOnly = []
    let skipped = 0
    const usedIds = new Set()
    items.forEach((it, index) => {
      const raw = readAccountItem(it, learned.accounts)
      if (!raw) {
        skipped++
        return
      }
      const account = toLinkedAccount(meta, raw, usedIds)
      run.nav.set(account.id, { index, name: raw.name, mask: raw.mask, linked: isSafeAccountLink(it), cents: raw.cents })
      if (account.balance === null) txOnly.push({ id: account.id, name: account.name, account, reason: 'balance-unreadable' })
      else accounts.push(account)
    })
    return { accounts, txOnly, skipped }
  }

  async function readBalance(_page, account) {
    const nav = run.nav.get(account.id)
    if (!nav || nav.cents === null || nav.cents === undefined) return null
    return account.balance ?? null
  }

  async function readTransactions(page, entry, { since } = {}) {
    const account = entry?.account ?? entry
    let learned = loadLearned()
    const nav = run.nav.get(account.id)
    if (!learned?.transactions || !nav) return { transactions: [], skipped: 0 }
    const onlyOne = run.nav.size === 1
    if (!learned.transactions.samePage) {
      if (!nav.linked) return { transactions: [], skipped: 0 }
      if (!(await goToAccounts(page))) throw new NeedsSignIn(`Levels' saved ${meta.name} page layout no longer matches — sign in again so Levels can re-learn it.`, 'relearn')
      // Rows can move; find this account's row by name and last digits.
      const items = (await snapshot(page, learned.accounts.row)).groups[0].items
      let index = items.findIndex((it) => {
        const a = readAccountItem(it, learned.accounts)
        return a && a.name === nav.name && a.mask === nav.mask
      })
      if (index < 0) index = nav.index
      report('reading-transactions', `Reading ${meta.name} — ${account.name}…`)
      if (!(await openAccount(page, learned.accounts.row, index))) return { transactions: [], skipped: 0 }
    } else if (!onlyOne) {
      return { transactions: [], skipped: 0 }
    }
    // Each account may have its own page template (a card page differs from a
    // chequing page): use its own learned spec if it has one, else the default.
    let spec = learned.byAccount?.[account.id] ?? learned.transactions
    await scrollToLoad(page, spec.row)
    let group = (await snapshot(page, spec.row)).groups[0]
    const sameHeaders = (a, b) => (a ?? []).join('|').toLowerCase() === (b ?? []).join('|').toLowerCase()
    if (!group.items.length || (spec.layout === 'table' && !sameHeaders(group.headers, spec.headers))) {
      const full = await snapshot(page)
      assertStillSignedIn(full)
      const probe = learnTransactions(full)
      if (probe) {
        const { matched: _m, ...fresh } = probe
        if (!group.items.length && !run.headed && !learned.byAccount?.[account.id]) {
          // The default layout matched nothing but rows are there: the bank changed its pages.
          throw new NeedsSignIn(`Levels' saved ${meta.name} transaction layout no longer matches — sign in again so Levels can re-learn it.`, 'relearn')
        }
        learned = { ...learned, byAccount: { ...(learned.byAccount ?? {}), [account.id]: fresh } }
        saveLearned(learned)
        spec = fresh
        group = (await snapshot(page, spec.row)).groups[0]
      }
    }
    const liability = account.class === 'liability'
    const transactions = []
    let skipped = 0
    for (const it of group.items) {
      const raw = readTxItem(it, spec)
      if (!raw) {
        skipped++
        continue
      }
      const tx = makeTransaction({
        source: meta.id,
        accountId: account.id,
        date: raw.date,
        amountCents: signedCents(raw, spec.signRule, { liability }),
        currency: 'CAD',
        rawDescription: raw.rawDescription,
        pending: raw.pending,
        sourceTxId: raw.sourceTxId,
        cls: liability ? 'liability' : 'cash',
      })
      if (!tx) {
        skipped++
        continue
      }
      if (!since || tx.date >= since) transactions.push(tx)
    }
    if (!learned.transactions.samePage) await backToAccounts(page)
    return { transactions, skipped }
  }

  function buildPayload({ accounts, transactions, windowFrom, windowTo, syncedAt = new Date().toISOString() }) {
    return {
      format: 'levels-linked-v1',
      source: SOURCE,
      // One bank per run: the server replaces only this bank's accounts (server/linked.mjs).
      scope: 'institution',
      syncedAt,
      windowFrom,
      windowTo,
      institutions: [{ id: meta.id, institutionId: meta.id, name: meta.name, status: 'ok', updatedAt: syncedAt }],
      accounts,
      holdings: [],
      investmentTransactions: [],
      transactions,
    }
  }

  async function discover(page) {
    await ensureLogin(page, { headed: true })
    const learned = await learn(page)
    console.log(JSON.stringify({ bank: meta.id, accountsRow: learned.accounts.row, accountsSeen: learned.accountsSeen?.length ?? 0, transactions: learned.transactions ? { row: learned.transactions.row, layout: learned.transactions.layout, signRule: learned.transactions.signRule, signUncertain: learned.transactions.signUncertain, dateOrder: learned.transactions.dateOrder, dateOrderUncertain: learned.transactions.dateOrderUncertain } : null }, null, 2))
    return learned
  }

  return {
    id: meta.id,
    name: meta.name,
    loginUrl: meta.loginUrl,
    loginUrlSource: meta.loginUrlSource ?? '',
    hosts: meta.hosts,
    tuned: false,
    beta: true,
    status: 'beta, untested',
    source: SOURCE,
    learnedFile: file,
    hasLearned: () => !!loadLearned(),
    forgetLearned: () => {
      run.learned = null
      if (existsSync(file)) unlinkSync(file)
    },
    forceRelearn: () => {
      run.learned = null
    },
    isLoggedIn,
    ensureLogin,
    listAccounts,
    readBalance,
    readTransactions,
    withLastKnownBalances: withLastKnownBalancesGeneric,
    dedupeTransactions: dedupeById,
    buildPayload,
    discover: (page) => discover(page),
    learn,
  }
}
