#!/usr/bin/env node
/**
 * Local bank sync runner.
 *   node scripts/bank-sync/run.mjs [--bank <id>] [--headed] [--discover] [--dry-run]
 *   --bank <id>      Which bank provider to run (default: koho). Providers live in
 *                    scripts/bank-sync/providers/<id>.mjs; each bank has its own
 *                    browser profile in data/bank-browser/<id>/ (KOHO keeps its
 *                    existing data/bank-browser/ profile if it already has one).
 *   --headed         Open a visible browser window (needed the first time, and
 *                    whenever the session expired or 2FA is asked for — the user
 *                    signs in by hand, or Levels autofills from the macOS
 *                    Keychain and asks for a 2FA code in the Levels UI).
 *                    Default is headless (for the 6-hour schedule).
 *   --discover       Capture KOHO page structure to data/bank-sync/discover-koho.json
 *                    (no account numbers, no balances) so selectors can be built.
 *   --probe          Same as --discover --auto, but the point is the balance probe:
 *                    after each capture it prints every standalone amount with its
 *                    parent and siblings, so a balance element can be identified.
 *   --session        Report the KOHO session: current URL, logged-in or not, and the
 *                    KOHO cookies (names + expiry only, never values) plus the login
 *                    page's form controls when signed out (is there a "remember me"?).
 *   --dry-run        Print counts only, write nothing.
 *   --relearn        Auto-connect banks (beta): forget the learned page layout and
 *                    learn it again after sign-in (needs --headed).
 * Auto-connect banks (every bank except KOHO, see providers/banks.mjs) learn their
 * pages after the first sign-in and save what they learned (selectors only) to
 * data/bank-sync/<id>-selectors.json; later syncs reuse it headless.
 * A real run backs up the current linked data to ~/levels-backups/linked-<timestamp>.json
 * before POSTing the new payload to the local Levels server (POST /api/bank-sync).
 * Only counts are ever printed. No passwords, no balances, no account numbers.
 * Hands-off by default: a real run is headless, reads nothing from stdin and never
 * opens a window. If the saved session expired it fails fast with NEEDS_SIGNIN (exit
 * code 2) instead of waiting — sign in again from the app's Sync panel, or with
 * --headed once. Every exit closes the browser cleanly first (including Ctrl+C),
 * so the saved session survives to the next run.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'
import { launchNormalChrome, closeNormalChrome } from './normal-chrome.mjs'
import { atomicWriteJson, daysAgoISO, todayISO } from './shared.mjs'
import { minimizeWindow } from './browser.mjs'
import { setReporter, report } from './progress.mjs'
import { getProvider, listProviders, parseBankArg, resolveProfileDir, safeBankId } from './providers/index.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const RUN_DIR = path.join(ROOT, 'data', 'bank-sync')
const LAST_RUN_FILE = path.join(RUN_DIR, 'last-run.json')
const BACKUP_DIR = path.join(homedir(), 'levels-backups')

const args = process.argv.slice(2)
const bank = parseBankArg(args)
const PROFILE_DIR = resolveProfileDir(ROOT, bank)
const headed = args.includes('--headed')
// Per-bank files the app polls (GET /api/banks): the last result and live progress.
// They hold counts and short messages only — never balances, account numbers or credentials.
const FILE_ID = safeBankId(bank) ?? 'unknown'
const STATUS_FILE = path.join(RUN_DIR, `status-${FILE_ID}.json`)
const PROGRESS_FILE = path.join(RUN_DIR, `progress-${FILE_ID}.json`)
function writeStatus(obj) {
  try {
    mkdirSync(RUN_DIR, { recursive: true })
    atomicWriteJson(LAST_RUN_FILE, obj)
    atomicWriteJson(STATUS_FILE, obj)
  } catch {
    /* best-effort */
  }
}
setReporter((phase, message) => {
  console.log(`[${phase}] ${message}`)
  try {
    mkdirSync(RUN_DIR, { recursive: true })
    atomicWriteJson(PROGRESS_FILE, { at: new Date().toISOString(), bank, phase, message })
  } catch {
    /* best-effort */
  }
})
const discover = args.includes('--discover')
const dryRun = args.includes('--dry-run')
const port = Number(process.env.LEVELS_API_PORT ?? 8787)
const windowDays = Number(process.env.LEVELS_SYNC_WINDOW_DAYS ?? 90)

/**
 * Clean shutdown: every exit path closes the browser context first. A killed run
 * used to leave Chromium in a "didn't shut down correctly" state, which wiped the
 * saved session and forced an SMS 2FA on the next run. The context is closed on
 * success, on every failure, and on SIGINT/SIGTERM (Ctrl+C, or the process being
 * stopped). SIGKILL cannot be caught — nothing can close cleanly after that.
 */
let context = null
let shuttingDown = false
let normalBrowser = null
let normalChild = null
async function closeBrowser() {
  if (normalBrowser || normalChild) {
    const browser = normalBrowser
    const child = normalChild
    normalBrowser = null
    normalChild = null
    context = null
    await closeNormalChrome(browser, child)
    return
  }
  if (context) {
    const c = context
    context = null
    await c.close().catch(() => {})
  }
}
process.on('SIGINT', async () => {
  if (shuttingDown) return
  shuttingDown = true
  console.error('Interrupted — closing the browser cleanly…')
  await closeBrowser()
  process.exit(130)
})
process.on('SIGTERM', async () => {
  if (shuttingDown) return
  shuttingDown = true
  await closeBrowser()
  process.exit(143)
})

async function fail(msg, code = 1) {
  await closeBrowser()
  console.error(msg)
  process.exit(code)
}
function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/:/g, '-') + 'Z'
}

const adapter = getProvider(bank)
if (!adapter) await fail(`Bank "${bank}" has no provider. Available: ${listProviders().map((p) => p.id).join(', ')}.`)

async function getStoredLinked() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/linked`)
    if (!res.ok) return null
    return ((await res.json()).linked ?? null)
  } catch {
    return null
  }
}

try {
  mkdirSync(PROFILE_DIR, { recursive: true })
  chmodSync(PROFILE_DIR, 0o700)
  mkdirSync(RUN_DIR, { recursive: true })
  let browserContext
  try {
    if (bank !== 'koho') {
      // Other banks sign in inside the installed Google Chrome, started normally.
      // Playwright's Chrome for Testing is marked as automated, and Desjardins
      // answered that window with Access Denied during sign-in.
      const launched = await launchNormalChrome(PROFILE_DIR)
      normalBrowser = launched.browser
      normalChild = launched.child
      browserContext = launched.context
    } else {
      browserContext = await chromium.launchPersistentContext(PROFILE_DIR, {
        headless: !headed,
        // A headed run minimizes its window after sign-in and keeps reading in the
        // same session; these flags stop Chromium from pausing a minimized window.
        args: headed
          ? ['--no-first-run', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
          : ['--no-first-run'],
      })
    }
  } catch (err) {
    await fail(
      `Could not open the browser (${err.message ?? err}). ` +
        (headed
          ? 'A visible window needs a logged-in Mac session.'
          : 'Try again with --headed, or check that Google Chrome is installed.'),
    )
  }
  context = browserContext
  const openPages = context.pages()
  // A leftover Chrome can keep an empty tab in front. The signed-in bank page is
  // often a later tab, and opening the login URL on top of it signs the session out.
  let page =
    openPages.find((p) => {
      const url = p.url()
      return url && url !== 'about:blank' && !url.startsWith('chrome://')
    }) ??
    openPages[0] ??
    (await context.newPage())
  // Later syncs of the other banks use this same normal Chrome window, not headless
  // Chrome, because headless Chrome identifies itself as HeadlessChrome.
  if (bank !== 'koho' && !headed) await minimizeWindow(page)
  report('opening', `Opening ${adapter.name}…`)
  let alreadySignedIn = false
  if (bank !== 'koho' && typeof adapter.isLoggedIn === 'function') {
    for (const candidate of openPages) {
      if (await adapter.isLoggedIn(candidate).catch(() => false)) {
        page = candidate
        alreadySignedIn = true
        break
      }
    }
  }
  if (!alreadySignedIn) {
    let startUrl = adapter.loginUrl
    if (bank !== 'koho') {
      try {
        const learned = JSON.parse(readFileSync(path.join(RUN_DIR, `${bank}-selectors.json`), 'utf8'))
        if (typeof learned?.accounts?.pageUrl === 'string' && learned.accounts.pageUrl.startsWith('https://')) {
          startUrl = learned.accounts.pageUrl
        }
      } catch {
        /* no learned accounts page yet */
      }
    }
    await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  }

  if (args.includes('--session')) {
    if (!adapter.session) await fail(`--session is not available for ${adapter.name}.`)
    const info = await adapter.session(page)
    console.log(JSON.stringify(info, null, 2))
    await closeBrowser()
    process.exit(0)
  }

  if (args.includes('--probe')) {
    if (!adapter.probe) await fail(`--probe is not available for ${adapter.name}.`)
    await adapter.probe(page)
    await closeBrowser()
    process.exit(0)
  }

  if (discover) {
    if (!adapter.discover) await fail(`--discover is not available for ${adapter.name}.`)
    await adapter.discover(page, { auto: args.includes('--auto') })
    await closeBrowser()
    process.exit(0)
  }

  if (args.includes('--relearn')) {
    if (!headed) await fail('--relearn needs --headed (you sign in, then Levels re-learns the pages).')
    adapter.forceRelearn?.()
  }
  report('sign-in', headed ? `Sign in to ${adapter.name} in the window that opened.` : `Checking the saved ${adapter.name} session…`)
  // Pass the local API port through so a provider can ask the Levels UI for a
  // 2FA code (it only ever reads the sanitized result back from the server).
  process.env.LEVELS_API_PORT = String(port)
  await adapter.ensureLogin(page, { headed })
  report('reading', 'Signed in. Reading accounts…')
  // Signed in: the visible window gets out of the way; the sync continues in the same session.
  if (headed) await minimizeWindow(page)
  const { accounts, txOnly, skipped: skippedAccounts } = await adapter.listAccounts(page)
  const windowTo = todayISO()
  const windowFrom = daysAgoISO(windowDays)
  let allTxs = []
  let skippedTx = 0
  // Transactions sync for every account, including txOnly ones whose balance
  // could not be read — a missing balance must never cost the transactions.
  for (const account of [...accounts, ...txOnly]) {
    const { transactions, skipped } = await adapter.readTransactions(page, account, { since: windowFrom })
    skippedTx += skipped
    for (const tx of transactions) {
      if (tx.date < windowFrom || tx.date > windowTo) continue
      allTxs.push(tx)
    }
  }
  report('saving', 'Saving to Levels…')
  const { list: txs, removed: duplicates } = adapter.dedupeTransactions(allTxs)
  const stored = await getStoredLinked()
  const storedIds = new Set((stored?.transactions ?? []).map((t) => t.id))
  const wouldAdd = txs.filter((t) => !storedIds.has(t.id)).length
  // The server REPLACES stored accounts with the payload, so txOnly accounts get
  // their last known balance carried forward (recorded below); without a previous
  // balance they are omitted from accounts[] but their transactions still sync.
  const { accounts: payloadAccounts, carried, omitted } = adapter.withLastKnownBalances(accounts, txOnly, stored?.accounts ?? [])
  const payload = adapter.buildPayload({ accounts: payloadAccounts, transactions: txs, windowFrom, windowTo })
  // The fetched date range settles whether the history page covers the whole
  // 90-day window or only the current month (it has a month selector).
  const dates = txs.map((t) => t.date).sort()
  const dateFrom = dates[0] ?? null
  const dateTo = dates[dates.length - 1] ?? null

  if (dryRun) {
    console.log(
      JSON.stringify({ bank, dryRun: true, accounts: payloadAccounts.length, skippedAccounts, txOnly: txOnly.length, carriedBalances: carried, omittedAccounts: omitted, transactions: txs.length, duplicatesRemoved: duplicates, skippedTx, wouldAdd, windowFrom, windowTo, dateFrom, dateTo }),
    )
    await closeBrowser()
    process.exit(0)
  }

  if (stored) {
    mkdirSync(BACKUP_DIR, { recursive: true })
    const backupFile = path.join(BACKUP_DIR, `linked-${stamp()}.json`)
    writeFileSync(backupFile, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 })
    chmodSync(backupFile, 0o600)
    console.log(`Backed up current linked data to ${backupFile}`)
  } else {
    console.log('No linked data stored yet — nothing to back up.')
  }

  let res
  try {
    res = await fetch(`http://127.0.0.1:${port}/api/bank-sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    await fail(`Levels server is not running on 127.0.0.1:${port} — start it first (npm run dev:full). The payload was NOT saved.`)
  }
  const out = await res.json().catch(() => ({}))
  if (!res.ok) await fail(`Import failed: ${res.status} ${out.error ?? JSON.stringify(out)}`)
  console.log(
    JSON.stringify({ bank, accounts: payloadAccounts.length, skippedAccounts, txOnly: txOnly.length, carriedBalances: carried, omittedAccounts: omitted, transactionsReceived: txs.length, duplicatesRemoved: duplicates, skippedTx, transactionsStored: out.transactionsStored, transactionsAdded: out.transactionsAdded, syncedAt: out.syncedAt, dateFrom, dateTo }),
  )
  report('done', `Synced ${payloadAccounts.length} account(s), ${out.transactionsAdded ?? 0} new transaction(s).`)
  writeStatus({
    at: new Date().toISOString(),
    bank,
    ok: true,
    accounts: payloadAccounts.length,
    txOnly: txOnly.length,
    carriedBalances: carried,
    omittedAccounts: omitted,
    transactionsReceived: txs.length,
    transactionsAdded: out.transactionsAdded,
    transactionsStored: out.transactionsStored,
    skippedTx,
    duplicatesRemoved: duplicates,
  })
  await closeBrowser()
  process.exit(0)
} catch (err) {
  const msg = String(err?.message ?? err)
  if (msg.startsWith('NEEDS_SIGNIN')) {
    console.error(msg)
    try {
      report('needs-sign-in', 'Sign in again to continue.')
      writeStatus({ at: new Date().toISOString(), bank, ok: false, code: 'NEEDS_SIGNIN', error: msg.slice(0, 300) })
    } catch {
      /* best-effort */
    }
    await closeBrowser()
    process.exit(2)
  }
  console.error(`Local sync failed: ${msg}`)
  report('failed', 'Sync failed — see the run log.')
  writeStatus({ at: new Date().toISOString(), bank, ok: false, error: msg.slice(0, 300) })
  await closeBrowser()
  process.exit(1)
}


