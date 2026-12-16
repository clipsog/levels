/**
 * KOHO provider for the local bank sync (scripts/bank-sync/providers/koho.mjs).
 * Moved here unchanged from scripts/bank-sync/koho.mjs (which now re-exports this
 * file). The standard provider object is the default export at the bottom.
 * Built from the real /transactions page (discover run 2026-12-06, 55 elements):
 * - After login KOHO lands on /transactions (the Spending account). Nav: Spending
 *   /transactions, Savings /savings. "Latest activity" rows are <button class="rounded-8 group">
 *   with 3 lines of text: name / "8:07 PM • Nov 30 • Interest" / "$12.34" or "+$12.34".
 * - Sign rule (established by the discover output, not guessed): money OUT is shown
 *   as a plain "$12.34", money IN as "+$12.34". There is no minus sign on the page.
 * - Dates have no year ("Nov 30") — the year is inferred (current year, minus one if future).
 * - The third segment of the middle line is KOHO's own category (Retail, Bills and Services,
 *   Interest, Other, Entertainment) and is mapped to Plaid primaries.
 * - Crypto: /crypto is part of the auto-discover/probe pages, and the account
 *   `koho:crypto` (type investment, name "Koho Crypto") is configured with an
 *   empty balance selector for now — no selectors are guessed for that page; the
 *   balance is filled in from a probe run. Until then it syncs tx-only and is
 *   carried in the payload by withLastKnownBalances.
 * - Second discover run (2026-12-06, auto, 3 pages): the Spending balance lives in
 *   the "Spendable balance" card (div.rounded-12.bg-surface-default); the amount is
 *   read from the card text, anchored to the label, so a hidden balance is skipped
 *   rather than mistaken for a transaction amount. The /savings page has no main
 *   balance: it shows cards (div.rounded-12.bg-surface-accent-primary-muted) titled
 *   by an h2 — "Interest earned", "Vault", "RoundUps" — with the amount in
 *   div.type-number-medium. The Savings balance is Vault + RoundUps (Interest
 *   earned is ignored), each read anchored to its h2 title; if a card is missing
 *   or hidden the balance is unreadable and the last known balance is carried
 *   forward instead of guessing a partial sum. Accounts are pages, not rows:
 *   Spending /transactions, Savings /savings; full activity is /transactions/history.
 * - The history page renders rows lazily (the auto capture found none on first paint)
 *   and has a month selector, so it may be month-scoped; the sync scrolls to load
 *   rows and the dry-run prints the fetched date range, which settles the question.
 * - Balance unreadable != account dropped: an account whose balance cannot be read
 *   (hidden balance, missing selector) still syncs its transactions; the payload
 *   carries its last known balance forward (recorded in the run log), because the
 *   server REPLACES stored accounts with the payload — omitting the account would
 *   delete its card from the UI. If the balance is hidden, the adapter tries the
 *   "Show balance" toggle, reads, then re-hides it. Diagnostics are booleans only.
 * - Sessions are short-lived: a fresh launch landed on login.koho.ca ~12 min after
 *   the last sign-in, with a clean shutdown in between. The --session probe reports
 *   the KOHO cookies (names + expiry, never values) and the login form, so the
 *   lifetime and any "remember me" option can be read off instead of guessed.
 * - Selectors live in data/bank-sync/koho-selectors.json (from the real structure).
 *   Normal runs refuse to start without that file.
 *
 * Keychain resync: when the session has expired, ensureLogin tries the
 * macOS Keychain (service `levels-bank-koho`) to autofill the sign-in form —
 * headed or headless — and, if a 2FA challenge appears, asks the Levels UI
 * for the code via the local server and types it into the challenge field.
 *
 * The only credentials this adapter ever types are a username/password the
 * user explicitly saved in the macOS Keychain, and a 2FA code the user submits
 * in the Levels UI. It never logs balances or account numbers. Counts only.
 */
import { createInterface } from 'node:readline'
import path from 'path'
import { fileURLToPath } from 'url'
import { atomicWriteJson, daysAgoISO, readJsonFile, sha256Hex, todayISO } from '../shared.mjs'
import { makeTransaction, toCents } from '../model.mjs'
import { categorizeWithLocalRules } from '../../categorization-rules.mjs'
import { tryKeychainSignIn } from '../keychain-login.mjs'

export const BANK = 'koho'
export const LOGIN_URL = 'https://web.koho.ca/transactions'
export const SOURCE = 'Local bank sync (Playwright, read-only, on this Mac)'
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const SELECTORS_FILE = path.join(ROOT, 'data', 'bank-sync', 'koho-selectors.json')
export const DISCOVER_FILE = path.join(ROOT, 'data', 'bank-sync', 'discover-koho.json')

export function loadSelectors() {
  const sel = readJsonFile(SELECTORS_FILE)
  if (!sel || typeof sel !== 'object') {
    throw new Error(
      'No KOHO selectors yet — run "node scripts/bank-sync/run.mjs --bank koho --discover --headed" first, then copy scripts/bank-sync/koho-selectors.example.json to data/bank-sync/koho-selectors.json and fill it in from data/bank-sync/discover-koho.json.',
    )
  }
  return sel
}

/* ---------- parsing (selector-independent, tested) ---------- */

/**
 * KOHO's web UI shows money OUT as a plain "$12.34" (no sign) and money IN as "+$12.34"
 * — established by the discover output. So: "+$1,200.00" -> 1200, "-$12.34" -> -12.34,
 * "($5.00)" -> -5, "−$3.50" (U+2212) -> -3.5, "$12.34" -> -12.34. Text with no $ and no
 * sign is not an amount -> null.
 */
export function parseKohoAmount(text) {
  if (typeof text !== 'string') return null
  const hasDollar = text.includes('$')
  let t = text.trim().replace(/\u2212/g, '-').replace(/[$,\s]/g, '')
  if (!t) return null
  let neg = false
  let signed = false
  if (/^\(.*\)$/.test(t)) {
    neg = true
    signed = true
    t = t.slice(1, -1)
  }
  if (t.startsWith('-')) {
    neg = true
    signed = true
    t = t.slice(1)
  } else if (t.startsWith('+')) {
    signed = true
    t = t.slice(1)
  } else if (hasDollar) {
    // Plain "$12.34" on KOHO's web UI is money out.
    neg = true
    signed = true
  }
  if (!signed) return null
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  const v = neg ? -Math.abs(n) : Math.abs(n)
  return v === 0 ? 0 : v
}

/** A balance is inherently positive unless shown negative: "$1,234.56" -> 1234.56, "-$12.00" -> -12. */
export function parseKohoBalance(text) {
  if (typeof text !== 'string') return null
  let t = text.trim().replace(/\u2212/g, '-').replace(/[$,\s]/g, '')
  if (!t) return null
  let neg = false
  if (/^\(.*\)$/.test(t)) {
    neg = true
    t = t.slice(1, -1)
  }
  if (t.startsWith('-')) {
    neg = true
    t = t.slice(1)
  } else if (t.startsWith('+')) {
    t = t.slice(1)
  }
  const n = Number(t)
  return Number.isFinite(n) ? (neg ? -Math.abs(n) : Math.abs(n)) : null
}

/**
 * Extract a balance from a card's text: the first $ amount within 30 characters
 * after the label (e.g. "Spendable balance"). The amount sits on the line right
 * after the label, so the window is deliberately tight: the card also contains
 * activity rows, and if the balance is hidden there is no $ after the label at
 * all — return null (skip the account) instead of mistaking a transaction amount
 * for the balance. With no label, the first $ amount wins.
 */
export function extractBalance(text, label = '') {
  const t = String(text ?? '').replace(/\u2212/g, '-')
  let hay = t
  if (label) {
    const i = t.toLowerCase().indexOf(String(label).toLowerCase())
    if (i === -1) return null
    hay = t.slice(i + String(label).length, i + String(label).length + 30)
  }
  const m = hay.match(/-?\$[\d,]+\.\d{2}|\(\$[\d,]+\.\d{2}\)/)
  if (!m) return null
  return parseKohoBalance(m[0])
}

/**
 * The /savings page has no single main balance: the Vault and RoundUps cards
 * (div.rounded-12.bg-surface-accent-primary-muted, titled by an h2, amount in
 * div.type-number-medium) together are the Savings balance; the Interest earned
 * card is ignored. Anchored by h2 title, never by position, so a layout change
 * can't silently swap amounts around. Returns the sum, or null when any card is
 * missing or its amount unreadable/hidden — a partial sum must never be guessed,
 * so the caller carries the last known balance forward instead.
 */
export const SAVINGS_CARD_TITLES = ['Vault', 'RoundUps']

export function sumCardBalances(cardsByTitle, titles = SAVINGS_CARD_TITLES) {
  if (!cardsByTitle || typeof cardsByTitle !== 'object') return null
  let total = 0
  for (const title of titles ?? []) {
    const text = cardsByTitle[title]
    if (text == null) return null
    // Within ONE card there is a single money amount, so anchor loosely: the
    // /savings cards carry a description sentence between the h2 title and the
    // amount ("Vault Protect your savings by locking it away in your vault.
    // $500.00") — well past extractBalance's tight 30-char window, which exists
    // to keep a big page card (Spending) from mistaking an activity amount for
    // the balance. Here the card text is already title-scoped, so the first $
    // amount after the title (or anywhere in the card) is the card's amount;
    // a hidden/masked card has no $ at all and still returns null.
    const v = extractBalance(String(text), title) ?? extractBalance(String(text), '')
    if (v === null) return null
    total += v
  }
  return total === 0 ? 0 : total
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }

/**
 * "2026-12-05" -> itself, "Dec 5, 2026" -> 2026-12-05, "Nov 30" (no year, as on KOHO's
 * web UI) -> the current year, minus one if that would be in the future.
 * "Today"/"Yesterday" -> relative to now. Anything else -> null.
 */
export function parseKohoDate(text, now = new Date()) {
  const t = String(text ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const m = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/)
  if (m) {
    const month = MONTHS[m[1].toLowerCase().slice(0, 3)]
    if (month === undefined) return null
    return `${m[3]}-${String(month + 1).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`
  }
  const m2 = t.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})$/)
  if (m2) {
    const month = MONTHS[m2[1].toLowerCase().slice(0, 3)]
    if (month === undefined) return null
    let year = new Date(now).getFullYear()
    const candidate = `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(m2[2])).padStart(2, '0')}`
    if (candidate > todayISO(now)) year -= 1
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(m2[2])).padStart(2, '0')}`
  }
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const lower = t.toLowerCase()
  if (lower === 'today') return todayISO(day)
  if (lower === 'yesterday') return daysAgoISO(1, day)
  return null
}

const CATEGORY_RULES = [
  [/payroll|salary|direct dep|employer/i, 'INCOME'],
  [/interest/i, 'INCOME'],
  [/e-?transfer|interac/i, null], // sign decides TRANSFER_IN / TRANSFER_OUT below
  [/tim hortons|starbucks|mcdonald|restaurant|caf[eé]|coffee|pizza|burger|sushi|grocery|loblaws|metro|iga|sobeys|food/i, 'FOOD_AND_DRINK'],
  [/shell|esso|petro|ultramar|gas|fuel/i, 'TRANSPORTATION'],
  [/uber|lyft|taxi|stm|transit/i, 'TRANSPORTATION'],
  [/amazon|walmart|costco|dollarama|canadian tire/i, 'GENERAL_MERCHANDISE'],
  [/netflix|spotify|disney|prime video|apple\.com\/bill/i, 'ENTERTAINMENT'],
  [/hydro|bell|rogers|videotron|internet|phone|mobile/i, 'RENT_AND_UTILITIES'],
  [/pharmaprix|shoppers|jean coutu|pharmacy/i, 'MEDICAL'],
  [/gym|fitness/i, 'PERSONAL_CARE'],
  [/insurance/i, 'GENERAL_SERVICES'],
  [/koho|bank fee|service fee/i, 'BANK_FEES'],
]

const KOHO_LABEL_MAP = {
  retail: 'GENERAL_MERCHANDISE',
  'bills and services': 'GENERAL_SERVICES',
  interest: 'INCOME',
  entertainment: 'ENTERTAINMENT',
  groceries: 'FOOD_AND_DRINK',
  restaurants: 'FOOD_AND_DRINK',
  transport: 'TRANSPORTATION',
  travel: 'TRAVEL',
  health: 'MEDICAL',
  other: 'UNKNOWN',
}

/**
 * Map a KOHO transaction to a Plaid primary category (src/linked.ts PLAID_MAP).
 * Order: transfer/payroll keywords first (unambiguous), then KOHO's own category label
 * from the activity row, then description keywords. Unknown -> UNKNOWN ("Other" in the
 * UI, overridable by merchant rules).
 */
export function kohoCategory(description, amount, kohoLabel = '') {
  const d = String(description ?? '')
  if (/e-?transfer|interac/i.test(d)) {
    return { primary: amount < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN', detailed: d.slice(0, 80), confidence: 'high' }
  }
  if (/payroll|salary|direct dep|employer/i.test(d)) {
    return { primary: 'INCOME', detailed: d.slice(0, 80), confidence: 'high' }
  }
  const label = String(kohoLabel ?? '').trim().toLowerCase()
  if (label && KOHO_LABEL_MAP[label] && KOHO_LABEL_MAP[label] !== 'UNKNOWN') {
    return { primary: KOHO_LABEL_MAP[label], detailed: d.slice(0, 80), confidence: 'medium' }
  }
  for (const [re, primary] of CATEGORY_RULES) {
    if (!primary) continue
    if (re.test(d)) {
      const detailed = /shell|esso|petro|ultramar|gas|fuel/i.test(d) && primary === 'TRANSPORTATION' ? 'GAS' : d.slice(0, 80)
      return { primary, detailed, confidence: 'medium' }
    }
  }
  return { primary: 'UNKNOWN', detailed: d.slice(0, 80), confidence: 'low' }
}

/**
 * Parse one activity row's text. KOHO renders each row as a button with 3 lines:
 *   "Amazon Mktplace Pmts Seattle Wa\n4:44 PM • Nov 26 • Retail\n+$12.34"
 *   "Flowave Digital\n1:28 PM • Nov 20 • Bills and Services\n$45.00"
 * Returns {date, description, amountText, kohoCategory, pending} or null when the
 * row has no recognizable date or amount line (skipped, counted, never guessed).
 * The date line's third segment (after the second "•") is KOHO's own category.
 */
export function parseKohoRowText(text) {
  const lines = String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return null
  const amountLine = [...lines].reverse().find((l) => l.includes('$'))
  if (!amountLine) return null
  const dateLine = lines.find((l) => /([A-Za-z]{3,9})\.?\s+(\d{1,2})/.test(l))
  if (!dateLine) return null
  const dateMatch = dateLine.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})/)
  const parts = dateLine.split('•').map((p) => p.trim())
  const description = lines.find((l) => l !== amountLine && l !== dateLine) ?? lines[0]
  return {
    date: `${dateMatch[1]} ${dateMatch[2]}`,
    description,
    amountText: amountLine,
    kohoCategory: parts.length >= 3 ? parts[2] : '',
    pending: /pending/i.test(text),
  }
}

function slug(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'account'
}

/** Stable transaction id: hash of date+amount+description+account. Same run twice adds nothing. */
export function txId(accountId, { date, amount, description }) {
  const key = [date, Number(amount).toFixed(2), String(description ?? '').trim().toLowerCase(), accountId].join('|')
  return `koho:${sha256Hex(key).slice(0, 20)}`
}

export function normalizeKohoAccount(raw, index = 0, usedIds = new Set()) {
  const balance = typeof raw.balance === 'number' ? raw.balance : parseKohoBalance(raw.balanceText ?? raw.balance)
  if (!raw.name || balance === null) return null
  const name = String(raw.name).trim().replace(/\s+/g, ' ')
  let base = raw.id ? String(raw.id) : `koho:${slug(name)}`
  let id = base
  let n = 2
  while (usedIds.has(id)) {
    id = `${base}-${n++}`
  }
  usedIds.add(id)
  // Account kind: an explicit type/class in the raw entry (from the selectors
  // file) wins; otherwise infer from the name. Crypto is an investment account;
  // Savings a depository savings subtype; everything else checking.
  const isCrypto = typeof raw.type === 'string' && /investment/i.test(raw.type)
  const isInvestment = isCrypto || (raw.type === undefined && raw.class === undefined && /crypto/i.test(name))
  const cls = isInvestment ? 'investment' : String(raw.class ?? 'cash')
  const type = raw.type ? String(raw.type) : isInvestment ? 'investment' : 'depository'
  const subtype = raw.subtype ? String(raw.subtype) : isInvestment ? 'crypto' : /sav/i.test(name) ? 'savings' : 'checking'
  return {
    id,
    institution: 'Koho',
    institutionId: 'koho',
    name,
    class: cls,
    type,
    subtype,
    mask: String(raw.mask ?? '').replace(/\D/g, '').slice(-4),
    currency: 'CAD',
    balance,
    available: balance,
    limitEstimate: null,
    apr: null,
    nextPaymentDue: null,
    minimumPayment: null,
  }
}

/**
 * Raw row from the KOHO activity list: {date, description, amountText, pending?, kohoCategory?}
 * (usually the output of parseKohoRowText). Returns a canonical transaction (model.mjs, LinkedTx fields included), or null when the date
 * or the amount cannot be parsed (skipped, counted, never guessed).
 */
export function normalizeKohoTransaction(raw, accountId) {
  const date = parseKohoDate(raw.date)
  const amount = parseKohoAmount(raw.amountText)
  if (!date || amount === null || !raw.description) return null
  const description = String(raw.description).trim().replace(/\s+/g, ' ')
  // Apply local categorization rules first (user-defined merchant/description rules),
  // then fall back to KOHO-specific categorization (which uses KOHO's own category labels),
  // then to built-in categorize() via makeTransaction's default.
  const localCategory = categorizeWithLocalRules(description, Math.round(amount * 100), '')
  const kohoCat = kohoCategory(description, amount, raw.kohoCategory ?? '')
  // If local rules matched, use them; otherwise use Koho-specific categorization.
  // The local rules function already falls back to built-in categorize(), so we need to
  // check if it actually matched a local rule or just fell through.
  // We can detect this by checking if the result came from local rules (confidence would be 'medium' for local rules,
  // but built-in also uses 'medium'... better to just apply local rules separately).
  let category
  if (localCategory && localCategory.confidence !== 'low') {
    // Local rule matched (or transfer with high confidence)
    category = localCategory
  } else {
    // No local rule matched, use Koho-specific categorization
    category = kohoCat
  }
  // Canonical model (scripts/bank-sync/model.mjs). The id formula is the same as txId()
  // below, so KOHO transactions stored before the model keep their ids.
  return makeTransaction({
    source: BANK,
    accountId,
    date,
    amountCents: toCents(amount),
    currency: 'CAD',
    rawDescription: description,
    category,
    pending: !!raw.pending,
    sourceTxId: null,
  })
}

/** Dedupe by stable id, keeping the first copy. Returns {list, removed}. */
export function dedupeTransactions(txs) {
  const seen = new Set()
  const list = []
  let removed = 0
  for (const t of txs) {
    if (seen.has(t.id)) {
      removed++
      continue
    }
    seen.add(t.id)
    list.push(t)
  }
  return { list, removed }
}

export function buildLinkedPayload({ accounts, transactions, windowFrom, windowTo, syncedAt = new Date().toISOString() }) {
  return {
    format: 'levels-linked-v1',
    source: SOURCE,
    // One bank per run: the server replaces only this bank's accounts (server/linked.mjs).
    scope: 'institution',
    syncedAt,
    windowFrom,
    windowTo,
    institutions: [{ id: 'koho', institutionId: 'koho', name: 'Koho', status: 'ok', updatedAt: syncedAt }],
    accounts,
    holdings: [],
    investmentTransactions: [],
    transactions,
  }
}

/* ---------- browser scraping (needs selectors from discover) ---------- */

export async function isLoggedIn(page, selectors) {
  try {
    const u = new URL(page.url())
    if (u.hostname !== 'web.koho.ca') return false
    // web.koho.ca/transactions shows briefly before KOHO redirects signed-out users to login,
    // so the URL alone is not proof. Require real signed-in content: transaction rows or the app nav.
    const rowSel = selectors?.transactions?.row
    const rows = rowSel ? await page.locator(rowSel).count() : 0
    const nav = await page.locator('a[href="/savings"], a[href="/transactions"]').count()
    if (/^\/(transactions|savings)/.test(u.pathname) && (rows > 0 || nav > 0) && (await page.locator('input[type="password"]').count()) === 0) return true
  } catch {}
  const sel = selectors?.login?.loggedIn
  if (sel) {
    try {
      return await page.locator(sel).first().isVisible({ timeout: 3_000 })
    } catch {
      return false
    }
  }
  const url = page.url()
  if (/login|signin/i.test(url)) return false
  try {
    return (await page.locator('input[type="password"]').count()) === 0
  } catch {
    return false
  }
}

/**
 * If not signed in: try the macOS Keychain (Levels only ever types a stored
 * username/password, and a 2FA code the user submits in the Levels UI).
 * Headed mode then waits up to 10 minutes for the user to finish sign-in by
 * hand; headless mode fails fast with NEEDS_SIGNIN.
 */
export async function ensureLogin(page, selectors, { headed = false, waitMs = 600_000 } = {}) {
  // KOHO's web app redirects client-side after load (to /transactions or to login.koho.ca). Let it settle first.
  for (let i = 0; i < 15; i++) {
    if (await isLoggedIn(page, selectors)) return true
    if (/^login\./.test(new URL(page.url()).hostname) && i >= 3) break
    await page.waitForTimeout(1_000)
  }

  const keychain = await tryKeychainSignIn(page, BANK).catch(() => ({ filled: false, twofa: false }))
  if (keychain.filled || keychain.twofa) await page.waitForTimeout(2_000).catch(() => {})
  if (await isLoggedIn(page, selectors)) return true

  if (!headed) {
    throw new Error('NEEDS_SIGNIN: session expired or not signed in — re-run with --headed and sign in by hand (including 2FA), or save the login in the macOS Keychain.')
  }

  console.log('Not signed in. Sign in in the browser window (including 2FA). Waiting up to 10 minutes…')
  const start = Date.now()
  let triedTwofa = keychain.twofa
  while (Date.now() - start < waitMs) {
    await page.waitForTimeout(3_000)
    if (await isLoggedIn(page, selectors)) return true
    // A 2FA challenge can appear after the manual username/password step.
    if (!triedTwofa) {
      triedTwofa = await tryKeychainSignIn(page, BANK, { timeoutMs: 120_000 }).then((r) => r.twofa).catch(() => false)
      if (triedTwofa) await page.waitForTimeout(2_000).catch(() => {})
    }
  }
  throw new Error('NEEDS_SIGNIN: still not signed in after 10 minutes.')
}

async function textOf(locator) {
  try {
    const t = await locator.first().innerText({ timeout: 3_000 })
    return t.trim()
  } catch {
    return ''
  }
}

/**
 * If the balance is hidden, KOHO shows a "Show balance" toggle. Click it, read the
 * balance, then click it back to re-hide it — the display state is restored, and
 * only this dedicated browser profile is touched. Returns true when the balance
 * was revealed. Never throws; a missing toggle just means the balance is not
 * hidden (or the toggle's label changed — the probe capture will show it).
 */
async function tryRevealBalance(page) {
  try {
    const toggle = page.locator('button[aria-label*="show" i][aria-label*="balance" i]').first()
    if ((await toggle.count()) === 0) return false
    await toggle.click({ timeout: 3_000 })
    await page.waitForTimeout(500)
    return true
  } catch {
    return false
  }
}

async function tryRehideBalance(page) {
  try {
    const btn = page.locator('button[aria-label="Hide balance"]').first()
    if ((await btn.count()) > 0) await btn.click({ timeout: 3_000 }).catch(() => {})
  } catch {
    /* best-effort restore; the balance simply stays visible in the sync browser */
  }
}

/**
 * Collect the /savings-style cards by h2 title: {title: cardText}. Each card is
 * div.rounded-12.bg-surface-accent-primary-muted with an h2 title and the amount
 * in div.type-number-medium. textContent (not innerText) so a briefly-hidden card
 * still reports its title; the amount itself is read from the card text anchored
 * to the title. When a title has two rendered copies, the longer text (the
 * visible one, with real content) wins. Amounts never leave this page callback
 * except through the caller's anchored parse — and are never logged.
 */
export async function collectCardTexts(page, cardSelector) {
  const cards = await page.evaluate((cardSel) => {
    const best = {}
    for (const card of document.querySelectorAll(cardSel)) {
      const h = card.querySelector('h2')
      const title = (h?.textContent ?? '').trim()
      if (!title) continue
      const text = (card.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text.length > (best[title]?.length ?? 0)) best[title] = text
    }
    return best
  }, cardSelector).catch(() => ({}))
  return cards && typeof cards === 'object' ? cards : {}
}

/**
 * Read a multi-card balance (Savings = Vault + RoundUps): collect the cards,
 * anchor each amount to its h2 title, and sum. Falls back to the Show-balance
 * toggle when a card is hidden (masked amount). Returns {balance, revealed,
 * cardFound}; balance is null unless every card read cleanly — a partial sum is
 * never guessed, so the caller carries the last known balance forward.
 */
export async function readSavingsBalance(page, entry) {
  const cardSelector = entry.balanceCards?.selector ?? 'div.rounded-12.bg-surface-accent-primary-muted'
  const titles = entry.balanceCards?.titles ?? SAVINGS_CARD_TITLES
  // The cards paint after navigation; a snapshot taken before React renders them
  // collects nothing. Wait (bounded) for a card to be visible first — on timeout
  // fall through to the collect below, which simply reports unreadable.
  await page.waitForSelector(cardSelector, { state: 'visible', timeout: 10_000 }).catch(() => {})
  let cards = await collectCardTexts(page, cardSelector)
  let balance = sumCardBalances(cards, titles)
  let revealed = false
  if (balance === null) {
    revealed = await tryRevealBalance(page)
    if (revealed) {
      cards = await collectCardTexts(page, cardSelector)
      balance = sumCardBalances(cards, titles)
      await tryRehideBalance(page)
    }
  }
  console.log(
    `Savings cards for ${entry.name ?? entry.id}: ${titles.map((t) => `${t}=${cards[t] != null}`).join(' ')}; balance ${balance === null ? 'unreadable' : 'read'}${revealed ? ' (after revealing)' : ''}.`,
  )
  return { balance, revealed, cardFound: cards != null && Object.keys(cards).length > 0 }
}

/**
 * Which entries read their balance from titled cards instead of one anchored
 * label: an explicit `balanceCards: true` (or {titles}) in the selectors, or —
 * until the live selectors file says otherwise — the built-in Savings entry,
 * whose Vault + RoundUps sum is stable structure, not a guessed selector.
 */
export function savingsCardTitlesFor(entry) {
  if (entry?.balanceCards === true) return [...SAVINGS_CARD_TITLES]
  if (Array.isArray(entry?.balanceCards?.titles) && entry.balanceCards.titles.length) return [...entry.balanceCards.titles]
  if (typeof entry?.balanceCards === 'object' && entry.balanceCards !== null && entry.balanceCards.titles === undefined && entry.id === 'koho:savings') return [...SAVINGS_CARD_TITLES]
  if (entry?.id === 'koho:savings' && !entry.balance) return [...SAVINGS_CARD_TITLES]
  return null
}

/**
 * Navigate to an account page. Normally a direct goto of entry.url works. Some
 * pages (KOHO Crypto) never paint after a direct goto — the shell mounts but
 * React does not render the page content. In-app navigation from a page that
 * does render (e.g. /transactions) renders it correctly, so an entry may set
 * `navFrom` (a URL that paints) + `navLink` (the in-app nav link on it) to be
 * reached by clicking the link instead. Returns nothing; navigation failures
 * propagate to the caller.
 */
export async function gotoAccountPage(page, entry) {
  if (entry?.navFrom && entry?.navLink) {
    await page.goto(entry.navFrom, { waitUntil: 'domcontentloaded', timeout: 30_000 }); await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {}); await page.waitForTimeout(1_500)
    await page.locator(entry.navLink).first().click({ timeout: 10_000 })
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {}); await page.waitForTimeout(1_500)
    return
  }
  await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 30_000 }); await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {}); await page.waitForTimeout(1_500)
}

/**
 * Read one KOHO account page's balance (entry from selectors.accounts.pages):
 * visits entry.url and reads the balance card, anchored to entry.balanceAfter,
 * falling back to the DOM text and the Show-balance toggle. Returns
 * {balance, revealed}; balance is null when it cannot be read (never guessed).
 * Extracted verbatim from listAccounts so the provider can expose readBalance.
 */
export async function readKohoBalance(page, entry) {
  await gotoAccountPage(page, entry)
  if (savingsCardTitlesFor(entry)) {
    return readSavingsBalance(page, entry)
  }
  // The balance card paints after navigation; read only once the label and a $
  // amount after it appear in the page text (bounded wait — on timeout the reads
  // below simply miss and the balance stays unreadable, exactly as before).
  // Copy-agnostic: KOHO renders some cards twice (mobile + desktop), and the
  // first selector match may be the hidden copy that never paints its amount.
  if (entry.balanceAfter) {
    // Pages settle unevenly: a shell with no content (no headings, no $) can sit
    // for a while before React paints the real page — the /crypto diagnostics
    // showed textLen~700 with neither headings nor $, while discover (networkidle
    // + dwell + scroll rounds) captured it reliably. Poll copy-agnostically with
    // scroll nudges: label + $ within 200 chars in the page text. Bounded total.
    const painted = () => page.evaluate((label) => {
      const t = (document.body?.textContent ?? '').replace(/\s+/g, ' ')
      const i = t.toLowerCase().indexOf(label.toLowerCase())
      return i >= 0 && /\$[\d,]+\.\d{2}/.test(t.slice(i + label.length, i + label.length + 200))
    }, entry.balanceAfter).catch(() => false)
    const settleDeadline = Date.now() + 90_000
    let isPainted = await painted()
    while (!isPainted && Date.now() < settleDeadline) {
      await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); window.scrollTo(0, 0) }).catch(() => {})
      await page.waitForTimeout(2_000).catch(() => {})
      isPainted = await painted()
    }
  }
  let cardText = await textOf(page.locator(entry.balance))
  let balance = extractBalance(cardText, entry.balanceAfter ?? '')
  if (balance === null && entry.balanceAfter) {
    // KOHO renders the card twice (mobile + desktop layouts, one hidden). Read the label's own
    // container from the DOM text instead of rendered text, so the hidden copy can't blank it out.
    // The amount may sit outside the label's direct parent, so for EVERY label leaf
    // (not just the first — the first may be the hidden copy) walk up a bounded
    // number of ancestors and take the first whose text yields an anchored amount.
    const raw = await page.evaluate((label) => {
      // Deepest elements whose trimmed text IS the label. KOHO's label holder is
      // not a text leaf (it wraps an icon/element), so a children.length===0 test
      // misses it entirely — "deepest match" (no other match inside) is the test.
      const matches = [...document.querySelectorAll('body *')].filter((e) => (e.textContent || '').trim().toLowerCase() === label.toLowerCase())
      const leaves = matches.filter((e) => !matches.some((o) => o !== e && e.contains(o)))
      for (const leaf of leaves) {
        let node = leaf
        for (let depth = 0; node && depth < 8; depth++) {
          const text = (node.textContent ?? '').replace(/\s+/g, ' ')
          const i = text.toLowerCase().indexOf(label.toLowerCase())
          if (i >= 0 && /\$[\d,]+\.\d{2}/.test(text.slice(i + label.length, i + label.length + 30))) return text
          node = node.parentElement
        }
      }
      return leaves[0]?.parentElement?.textContent ?? ''
    }, entry.balanceAfter).catch(() => '')
    const b = extractBalance(raw, entry.balanceAfter)
    if (b !== null) { balance = b; cardText = raw }
  }
  if (balance === null && entry.balanceAfter) {
    // Body-text fallback: the amount is present in the flattened DOM text right
    // after the label (diagnostics show it ~15 chars along) even when neither the
    // rendered card text nor the ancestor walk surfaces it (the amount may live
    // in a sibling subtree). Same tight anchor as extractBalance, tried at every
    // label occurrence; first anchored amount wins, else still null.
    const bodyText = await page.evaluate(() => (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim()).catch(() => '')
    if (bodyText) {
      const low = bodyText.toLowerCase()
      const needle = entry.balanceAfter.toLowerCase()
      let at = 0
      while (balance === null) {
        const i = low.indexOf(needle, at)
        if (i < 0) break
        const m = bodyText.slice(i + needle.length, i + needle.length + 30).match(/-?\$[\d,]+\.\d{2}|\(\$[\d,]+\.\d{2}\)/)
        if (m) balance = parseKohoBalance(m[0])
        at = i + needle.length
      }
      if (balance !== null) cardText = bodyText
    }
  }
  let revealed = false
  if (balance === null) {
    const cardFound = cardText.length > 0
    const labelFound = (entry.balanceAfter ?? '') !== '' && cardText.toLowerCase().includes(entry.balanceAfter.toLowerCase())
    const dollarFound = /\$/.test(cardText)
    // Redacted structure diagnostics (no amounts): how far the first $ sits from
    // the label, and which elements carry the label — distinguishes a too-tight
    // anchor window from a masked/hidden balance or the wrong rendered copy.
    // Also: the label-end→first-$ distance in the text we actually read, and the
    // intervening characters with digit runs redacted (structure only, no values).
    const redactNums = (s) => String(s ?? '').replace(/\$[\d,]+(?:\.\d+)?/g, '[amount]').replace(/\d+/g, '[n]')
    const diagIn = (text, label) => {
      const t = String(text ?? '')
      const i = label ? t.toLowerCase().indexOf(label.toLowerCase()) : -1
      if (i < 0) return { dist: -1, between: '(no label)' }
      const after = t.slice(i + label.length)
      const m = after.match(/\$/)
      if (!m) return { dist: -1, between: '(label, no $)' }
      return { dist: m.index, between: redactNums(after.slice(0, m.index)).slice(0, 60) }
    }
    const probe = await page.evaluate((label) => {
      const t = (document.body?.textContent ?? '').replace(/\s+/g, ' ')
      const low = t.toLowerCase()
      const li = label ? low.indexOf(label.toLowerCase()) : -1
      const di = li >= 0 ? t.indexOf('$', li) : -1
      const dollarDist = li >= 0 && di >= 0 ? di - li : -1
      const labelled = label
        ? [...document.querySelectorAll('body *')].filter((e) => (e.textContent || '').trim().toLowerCase() === label.toLowerCase()).map((e) => `${e.tagName.toLowerCase()}.${typeof e.className === 'string' ? e.className.split(/\s+/).slice(0, 2).join(' ') : ''}`)
        : []
      const headings = [...document.querySelectorAll('h1, h2')].slice(0, 6).map((e) => (e.textContent || '').trim().slice(0, 40))
      const hasDollar = /\$[\d,]+\.\d{2}/.test(t)
      const hasAssets = low.includes('my assets')
      return { dollarDist, labelled: labelled.slice(0, 4), textLen: t.length, headings, hasDollar, hasAssets }
    }, entry.balanceAfter ?? '').catch(() => ({ dollarDist: -1, labelled: [], textLen: 0, headings: [], hasDollar: false, hasAssets: false }))
    const inCard = diagIn(cardText, entry.balanceAfter ?? '')
    console.log(`Balance unreadable for ${entry.name ?? entry.id}: cardFound=${cardFound} labelFound=${labelFound} dollarFound=${dollarFound} dollarDist=${probe.dollarDist} labelled=${probe.labelled.join(';') || '(none)'} cardDist=${inCard.dist} between=${JSON.stringify(inCard.between)} url=${page.url()} headings=${JSON.stringify(probe.headings)} hasDollar=${probe.hasDollar} hasAssets=${probe.hasAssets} textLen=${probe.textLen}. Trying the Show-balance toggle…`)
    revealed = await tryRevealBalance(page)
    if (revealed) {
      cardText = await textOf(page.locator(entry.balance))
      balance = extractBalance(cardText, entry.balanceAfter ?? '')
      await tryRehideBalance(page)
      console.log(`Show-balance toggle used for ${entry.name ?? entry.id}: balance ${balance === null ? 'still unreadable' : 'read'}, display restored to hidden.`)
    }
  }
  return { balance, revealed }
}

/**
 * KOHO accounts are pages, not rows: Spending lives at /transactions, Savings at
 * /savings (see selectors.accounts.pages). Visits each page and reads the balance
 * from that page's own balance card (entry.balance, anchored to entry.balanceAfter);
 * Savings has no single card, so its balance is the Vault + RoundUps cards read by
 * h2 title (see readSavingsBalance).
 *
 * A page whose balance cannot be read is NOT dropped: it comes back as a txOnly
 * entry (balance null), so its transactions still sync — the runner carries its
 * last known balance forward instead (see withLastKnownBalances). Dropping the
 * account used to drop its transactions too (a dry-run with 0 accounts and 0
 * transactions). A missing balance must never be guessed, and must never block
 * the accounts that can be read. When the balance cannot be read, the run logs
 * why as booleans (card found? label found? any $ in the card? revealed?) — no
 * balances are ever printed.
 */
export async function listAccounts(page, selectors) {
  const pages = selectors.accounts?.pages
  if (!Array.isArray(pages) || !pages.length) {
    throw new Error('No KOHO account pages configured — add accounts.pages to data/bank-sync/koho-selectors.json (see the example file).')
  }
  const accounts = []
  const txOnly = []
  const usedIds = new Set()
  let skipped = 0
  for (let i = 0; i < pages.length; i++) {
    const entry = pages[i]
    // Multi-card pages (Savings: Vault + RoundUps) read via readSavingsBalance even
    // with no single-card balance selector — the cards are anchored to their h2 titles.
    const multiCard = savingsCardTitlesFor(entry)
    if (!entry.balance && !multiCard) {
      console.log(`No balance selector yet for ${entry.name ?? entry.id} — fetching transactions only (balance stays null until the selector is filled in).`)
      if (!entry.activityUrl) {
        skipped++
        continue
      }
      txOnly.push({ id: entry.id, name: entry.name, url: entry.url, activityUrl: entry.activityUrl, reason: 'no-balance-selector', type: entry.type, class: entry.class, subtype: entry.subtype })
      continue
    }
    const { balance, revealed } = await readKohoBalance(page, entry)
    if (balance === null) {
      console.log(`Fetching transactions only for ${entry.name ?? entry.id} (balance null${revealed ? ' even after revealing' : ''} — the last known balance will be carried forward, if any).`)
      if (!entry.activityUrl) {
        skipped++
        continue
      }
      txOnly.push({ id: entry.id, name: entry.name, url: entry.url, activityUrl: entry.activityUrl, reason: 'balance-unreadable', type: entry.type, class: entry.class, subtype: entry.subtype })
      continue
    }
    const normalized = normalizeKohoAccount({ id: entry.id, name: entry.name, balance, mask: '', type: entry.type, class: entry.class, subtype: entry.subtype }, i, usedIds)
    if (!normalized) {
      skipped++
      continue
    }
    accounts.push(normalized)
  }
  return { accounts, txOnly, skipped }
}

/**
 * Build the payload's accounts array: the freshly read accounts, plus every
 * txOnly account whose balance was read on an earlier sync. The stored KOHO accounts
 * are REPLACED by the payload (server/linked.mjs mergeLinked), so omitting a
 * txOnly account would delete its card from the UI — the last known balance is
 * carried forward instead, and the run log says so. A txOnly account with no
 * previous balance is included with balance 0 so it still appears in the UI.
 * Pure function, tested.
 */
export function withLastKnownBalances(accounts, txOnly, storedAccounts = []) {
  const storedById = new Map((storedAccounts ?? []).filter((a) => a && typeof a.id === 'string').map((a) => [a.id, a]))
  const out = [...accounts]
  const carried = []
  const omitted = []
  const usedIds = new Set(accounts.map((a) => a.id))
  for (const t of txOnly ?? []) {
    const prev = storedById.get(t.id)
    // Preserve a prior account's kind (e.g. Crypto investment) when carrying it
    // forward; a stored class/type/subtype wins over name inference.
    const kind = prev && (prev.type || prev.class || prev.subtype) ? { type: prev.type, class: prev.class, subtype: prev.subtype } : { type: t.type, class: t.class, subtype: t.subtype }
    if (prev && typeof prev.balance === 'number') {
      const normalized = normalizeKohoAccount({ id: t.id, name: t.name, balance: prev.balance, mask: prev.mask ?? '', ...kind }, out.length, usedIds)
      if (normalized) {
        out.push(normalized)
        carried.push(t.id)
        continue
      }
    }
    // No stored balance: include the account with balance 0 so it appears in the UI.
    // Its transactions still sync; the balance will update on a future sync when readable.
    const normalized = normalizeKohoAccount({ id: t.id, name: t.name, balance: 0, mask: '', ...kind }, out.length, usedIds)
    if (normalized) {
      out.push(normalized)
    }
    omitted.push(t.id)
  }
  return { accounts: out, carried, omitted }
}

/**
 * Scroll until the row count stops growing. The history page renders rows lazily:
 * the auto-discover capture found none on first paint, so counting immediately
 * would report zero transactions. Scrolls the last row into view (or the window
 * to the bottom when there are no rows yet) and stops once a round adds nothing.
 */
async function scrollToLoad(page, rowSelector, maxRounds = 12) {
  if (!rowSelector) return
  let prev = -1
  for (let r = 0; r < maxRounds; r++) {
    let count = 0
    try {
      count = await page.locator(rowSelector).count()
    } catch {
      count = 0
    }
    if (count > 0 && count === prev) break
    prev = count
    try {
      if (count > 0) await page.locator(rowSelector).last().scrollIntoViewIfNeeded({ timeout: 3_000 })
      else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    } catch {
      break
    }
    await page.waitForTimeout(1_000)
  }
}

export async function fetchTransactions(page, selectors, account, activityUrl, entry = null) {
  if (!activityUrl) {
    throw new Error(`No activity URL for account ${account.id} — add activityUrl to its entry in accounts.pages in data/bank-sync/koho-selectors.json.`)
  }
  // Same page, same rendering quirk: when the account is reached by in-app nav
  // for its balance (see gotoAccountPage), reach it that way for activity too.
  if (entry?.navFrom && entry?.navLink && entry.url === activityUrl) {
    await gotoAccountPage(page, entry)
  } else {
    await page.goto(activityUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }); await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {}); await page.waitForTimeout(1_500)
  }
  try {
    await page.locator(selectors.transactions.row).first().waitFor({ timeout: 5_000 })
  } catch {
    /* no rows yet — scrollToLoad below will try to bring them in */
  }
  await scrollToLoad(page, selectors.transactions?.row)
  if (selectors.transactions?.nextPage) {
    for (let p = 0; p < 10; p++) {
      const next = page.locator(selectors.transactions.nextPage).first()
      let visible = false
      try {
        visible = await next.isVisible({ timeout: 3_000 })
      } catch {
        visible = false
      }
      if (!visible) break
      await next.click({ timeout: 5_000 }).catch(() => {})
      await page.waitForTimeout(1_500)
    }
  }
  const rows = page.locator(selectors.transactions.row)
  const count = await rows.count()
  const transactions = []
  let skipped = 0
  for (let i = 0; i < count; i++) {
    let text = ''
    try {
      text = await rows.nth(i).innerText({ timeout: 3_000 })
    } catch {
      skipped++
      continue
    }
    const parsed = parseKohoRowText(text)
    if (!parsed) {
      skipped++
      continue
    }
    const tx = normalizeKohoTransaction(parsed, account.id)
    if (!tx) {
      skipped++
      continue
    }
    transactions.push(tx)
  }
  return { transactions, skipped }
}

/* ---------- discover mode ---------- */

function redact(s) {
  return String(s ?? '')
    .replace(/\$[\d,\s]*\d+\.\d{2}/g, '[amount]')
    .replace(/\d{4,}/g, '[digits]')
    .slice(0, 80)
}

async function dumpPageStructure(page) {
  return page.evaluate(() => {
    const redact = (s) =>
      String(s ?? '')
        .replace(/\$[\d,\s]*\d+\.\d{2}/g, '[amount]')
        .replace(/\d{4,}/g, '[digits]')
        .slice(0, 80)
    const out = []
    const els = document.querySelectorAll('h1, h2, h3, nav a, button, a[href], input, select, textarea, table th, [role="button"], [role="link"]')
    for (const el of els) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      const cls = typeof el.className === 'string' ? el.className : ''
      out.push({
        tag: el.tagName.toLowerCase(),
        text: redact(el.innerText ?? el.value ?? ''),
        aria: el.getAttribute('aria-label') ?? '',
        id: el.id ?? '',
        cls: cls.split(/\s+/).slice(0, 2).join(' '),
        type: el.getAttribute('type') ?? '',
        name: el.getAttribute('name') ?? '',
        placeholder: redact(el.getAttribute('placeholder') ?? ''),
        href: el.getAttribute('href') ? new URL(el.getAttribute('href'), location.href).pathname : '',
      })
      if (out.length >= 200) break
    }
    // Second pass: elements showing a money amount (balances live in plain divs/spans
    // the first pass does not see). Amounts are redacted; only tag/class/id/aria survive.
    const money = []
    const all = document.querySelectorAll('div, span, p, strong, b')
    for (const el of all) {
      const t = el.innerText ?? ''
      if (!/\$[\d,]+\.\d{2}/.test(t)) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      const cls = typeof el.className === 'string' ? el.className : ''
      money.push({
        tag: el.tagName.toLowerCase(),
        text: redact(t),
        aria: el.getAttribute('aria-label') ?? '',
        id: el.id ?? '',
        cls: cls.split(/\s+/).slice(0, 2).join(' '),
      })
      if (money.length >= 40) break
    }
    // Third pass: balance probe — for every element whose text is exactly one money
    // amount, record its parent and siblings. The money list alone cannot tell which
    // amount is the balance; the parent context ("Spendable balance", "Interest
    // earned", "Vault"...) can. Amounts are redacted, so no values leave the Mac.
    const amountContexts = []
    for (const el of all) {
      const t = (el.innerText ?? '').trim()
      if (!/^\+?\$[\d,]+\.\d{2}$/.test(t) && !/^-?\$[\d,]+\.\d{2}$/.test(t)) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      const parent = el.parentElement
      const sibs = parent ? [...parent.children].filter((c) => c !== el) : []
      const short = (node) => ({
        tag: node.tagName.toLowerCase(),
        cls: typeof node.className === 'string' ? node.className.split(/\s+/).slice(0, 2).join(' ') : '',
        text: redact(node.innerText ?? ''),
      })
      amountContexts.push({
        amount: { tag: el.tagName.toLowerCase(), cls: typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 2).join(' ') : '' },
        parent: parent ? short(parent) : null,
        siblings: sibs.slice(0, 4).map(short),
      })
      if (amountContexts.length >= 12) break
    }
    return { url: location.pathname, title: document.title, elements: out, money, amountContexts }
  })
}

/**
 * Discover mode: opens KOHO, waits for the user to sign in by hand, then captures the
 * current page's structure on every Enter press until he types "done". Saves to
 * data/bank-sync/discover-koho.json. No account numbers, no balances — amounts and
 * digit runs are redacted before anything is written. The capture also lists
 * money-bearing elements (divs/spans showing $ amounts) so the balance selector
 * can be found.
 *
 * Pages worth capturing: /transactions (Spending balance + activity rows),
 * /savings (Savings balance + activity), /transactions/history (the full activity
 * list the sync reads — the /transactions page only shows the latest activity),
 * /crypto (the Koho Crypto account — balance selector still to be pinned down by
 * the probe; nothing is guessed for it yet).
 */
export const DISCOVER_PATHS = ['/transactions', '/savings', '/transactions/history', '/crypto']

/**
 * Print the balance probe for captured pages: for every element whose text is
 * exactly one money amount, its parent and siblings. This is what pins down a
 * balance element — the parent text says which amount it is ("Spendable balance",
 * "Interest earned", "Vault"...). Amounts are redacted; only structure is shown.
 * Pure output, no browser needed.
 */
export function printBalanceProbe(pages) {
  console.log('--- BALANCE PROBE (amounts redacted, structure only) ---')
  for (const p of pages ?? []) {
    console.log(`Page ${p.url}:`)
    const contexts = p.amountContexts ?? []
    if (!contexts.length) {
      console.log('  (no standalone amounts found — the balance may be hidden, or the page had not loaded)')
      continue
    }
    for (const c of contexts) {
      const parent = c.parent ? `${c.parent.tag}.${c.parent.cls} :: ${c.parent.text}` : '(no parent)'
      const sibs = (c.siblings ?? []).map((s) => `${s.tag}.${s.cls} :: ${s.text}`).join(' | ')
      console.log(`  ${c.amount.tag}.${c.amount.cls} under ${parent}${sibs ? ` — siblings: ${sibs}` : ''}`)
    }
  }
  console.log('--- END BALANCE PROBE ---')
}

/** Automatic discover: opens each page itself and captures it. Needs a signed-in session (headed run waits for sign-in). */
export async function discoverKohoAuto(page, selectors) {
  const pages = []
  await ensureLogin(page, selectors, { headed: true })
  for (const p of DISCOVER_PATHS) {
    try {
      await page.goto(new URL(p, LOGIN_URL).href, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
      await page.waitForTimeout(2500)
      // The history page renders rows lazily — scroll a few times so the capture
      // sees the rows the sync will read, not an empty first paint.
      await scrollToLoad(page, selectors?.transactions?.row, 4)
      const structure = await dumpPageStructure(page)
      pages.push({ capturedAt: new Date().toISOString(), ...structure })
      console.log(`Captured ${structure.url} (${structure.elements.length} elements, ${(structure.money ?? []).length} money elements).`)
    } catch (err) {
      console.log(`Capture failed for ${p}: ${String(err.message ?? err)}`)
    }
  }
  atomicWriteJson(DISCOVER_FILE, { bank: 'koho', capturedAt: new Date().toISOString(), pages })
  console.log(`Discover saved to data/bank-sync/discover-koho.json (${pages.length} page(s)). No balances or account numbers were saved.`)
  printBalanceProbe(pages)
  return pages
}

/**
 * Session probe: why does the KOHO web session die? Reports the current URL,
 * whether the session is alive, and the KOHO cookies — names, domains and expiry
 * only, NEVER values. A session cookie (expires: "session") dies when the browser
 * closes; a dated expiry says how long the session actually lasts. When the
 * session is dead it also dumps the login page's form controls (checkboxes and
 * buttons, no values) — that shows whether KOHO offers a "remember me" / "keep
 * me signed in" option. Run: node scripts/bank-sync/run.mjs --bank koho --session
 */
export async function dumpSessionInfo(page, selectors) {
  // Let KOHO's client-side redirect settle (same 15 s loop as ensureLogin, but
  // never throws and never waits for user input — this is a read-only report).
  for (let i = 0; i < 15; i++) {
    if (await isLoggedIn(page, selectors)) break
    if (/^login\./.test(new URL(page.url()).hostname) && i >= 3) break
    await page.waitForTimeout(1_000)
  }
  const loggedIn = await isLoggedIn(page, selectors)
  const cookies = []
  try {
    const all = await page.context().cookies()
    for (const c of all) {
      if (!/koho\.ca$/.test(c.domain)) continue
      cookies.push({
        name: c.name,
        domain: c.domain,
        expires: c.expires > 0 ? new Date(c.expires * 1000).toISOString() : 'session',
        secure: !!c.secure,
        httpOnly: !!c.httpOnly,
      })
    }
  } catch {
    /* no cookie access — report without them */
  }
  let loginForm = null
  if (!loggedIn) {
    try {
      await page.goto('https://login.koho.ca/u/login/identifier', { waitUntil: 'domcontentloaded', timeout: 15_000 })
      await page.waitForTimeout(2_000)
      loginForm = await page.evaluate(() => {
        const out = []
        for (const el of document.querySelectorAll('input, button, a[href]')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0 && r.height === 0) continue
          out.push({
            tag: el.tagName.toLowerCase(),
            type: el.getAttribute('type') ?? '',
            name: el.getAttribute('name') ?? '',
            aria: el.getAttribute('aria-label') ?? '',
            text: (el.innerText ?? '').trim().slice(0, 60),
          })
          if (out.length >= 30) break
        }
        return out
      })
    } catch {
      loginForm = null
    }
  }
  return { url: page.url(), loggedIn, cookies, loginForm }
}

export async function discoverKoho(page) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve))
  const pages = []
  console.log('Discover mode. Sign in to KOHO in the browser window (including 2FA). Then, for each page below, navigate to it in the window and press Enter here to capture it: 1) /transactions  2) /savings  3) /transactions/history  4) /crypto. Type "done" + Enter to finish.')
  for (;;) {
    const answer = String(await ask('Press Enter to capture the current page, or type "done" + Enter to finish: ')).trim().toLowerCase()
    if (answer === 'done' || answer === 'quit' || answer === 'exit') break
    try {
      const structure = await dumpPageStructure(page)
      pages.push({ capturedAt: new Date().toISOString(), ...structure })
      console.log(`Captured ${structure.url} (${structure.elements.length} elements, ${(structure.money ?? []).length} money elements).`)
    } catch (err) {
      console.log(`Capture failed: ${String(err.message ?? err)}`)
    }
  }
  rl.close()
  atomicWriteJson(DISCOVER_FILE, { bank: 'koho', capturedAt: new Date().toISOString(), pages })
  console.log(`Discover saved to data/bank-sync/discover-koho.json (${pages.length} page(s)). No balances or account numbers were saved.`)
  console.log('Next: fill in accounts.balance in data/bank-sync/koho-selectors.json from the money-bearing element on the /transactions capture, then run a dry-run: node scripts/bank-sync/run.mjs --bank koho --dry-run --headed')
  return pages
}


/* ---------- standard provider interface (see providers/index.mjs) ---------- */

export const id = BANK
export const name = 'Koho'
export const loginUrl = LOGIN_URL

let cachedSelectors = null
/** Selectors are read once per run, from data/bank-sync/koho-selectors.json (same file and same error as before). */
function selectorsForRun() {
  if (!cachedSelectors) cachedSelectors = loadSelectors()
  return cachedSelectors
}

/**
 * The KOHO provider. A thin wrapper over the functions above: each method passes
 * the KOHO selectors through, so the behaviour is exactly the pre-provider adapter.
 * listAccounts returns {accounts, txOnly, skipped} (accounts already carry their
 * balance; txOnly accounts had none readable), like the original adapter did.
 */
export const provider = {
  id,
  name,
  loginUrl,
  tuned: true,
  beta: false,
  source: SOURCE,
  /** KOHO keeps using the legacy flat profile data/bank-browser/ when it already exists (see resolveProfileDir). */
  legacyProfile: true,
  hosts: ['koho.ca'],
  isLoggedIn: (page) => isLoggedIn(page, selectorsForRun()),
  ensureLogin: (page, opts) => ensureLogin(page, selectorsForRun(), opts),
  listAccounts: (page) => listAccounts(page, selectorsForRun()),
  async readBalance(page, account) {
    const entry = (selectorsForRun().accounts?.pages ?? []).find((p) => p.id === account.id) ?? account
    return (await readKohoBalance(page, entry)).balance
  },
  async readTransactions(page, account, { since } = {}) {
    const selectors = selectorsForRun()
    const entry = (selectors.accounts?.pages ?? []).find((p) => p.id === account.id)
    const out = await fetchTransactions(page, selectors, account, entry?.activityUrl ?? account.activityUrl, entry)
    if (!since) return out
    return { transactions: out.transactions.filter((t) => t.date >= since), skipped: out.skipped }
  },
  withLastKnownBalances,
  dedupeTransactions,
  buildPayload: buildLinkedPayload,
  discover: (page, { auto = false } = {}) => (auto ? discoverKohoAuto(page, selectorsForRun()) : discoverKoho(page)),
  probe: (page) => discoverKohoAuto(page, selectorsForRun()),
  session: (page) => dumpSessionInfo(page, selectorsForRun()),
}

export default provider
