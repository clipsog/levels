/**
 * Generic auto-connect: learn a bank's pages from page snapshots (generic/snapshot.mjs)
 * and read accounts and transactions with what was learned. Pure functions — no
 * browser — so they are tested against fake saved bank pages (test/fixtures/banks/).
 *
 * Nothing here is bank-specific and nothing is guessed silently: every row that
 * cannot be read is skipped and counted, and every uncertain decision (which sign
 * means money out, the order of numeric dates) is recorded in the learned spec so
 * the dry-run can show it.
 */
import { createHash } from 'node:crypto'
import { decideDateOrder, findDate, findMoney } from './parse.mjs'

const HEADER = {
  date: /^(transaction |posting |posted |effective )?date|^date (de|d['’])|^posted$|^jour$/i,
  description: /description|details|détails|libellé|libelle|transaction$|merchant|marchand|nature|opération|operation|payee|bénéficiaire/i,
  debit: /withdrawal|debit|débit|retrait|money out|paid out|sortie|charges?$|achats?/i,
  credit: /deposit|credit|crédit|dépôt|depot|money in|paid in|entrée|paiements?$|payments?$/i,
  amount: /^amount|montant|^\$$/i,
  balance: /balance|solde/i,
}

const PROMO = /\b(offer|offre|promo|earn|obtenez|bonus|apply now|demandez|get up to|jusqu['’]à|learn more|en savoir plus|limited time)\b/i
const ACCOUNT_WORDS = /chequing|checking|cheque|savings|saving|épargne|epargne|compte|account|visa|mastercard|amex|credit card|carte|tfsa|celi|rrsp|reer|fhsa|celiapp|resp|reee|line of credit|marge|mortgage|hypoth|loan|prêt|pret|spending|everyday|high interest|investment|placement/i
const BALANCE_LABEL = /(balance|solde|available|disponible|current|actuel)\s*:?\s*$/i
const DANGEROUS_LINK = /transfer|virement|pay(ment)?s?\b|paiement|send|envoyer|e-?transfer|interac|deposit|dépôt|withdraw|close|fermer|delete|supprimer|logout|log out|sign ?out|déconnexion|apply|demande|order|commander/i

export function isSafeAccountLink(item) {
  if (!item?.href) return false
  return !DANGEROUS_LINK.test(item.linkText ?? '') && !DANGEROUS_LINK.test(item.href.replace(/^https?:\/\/[^/]+/, ''))
}

function columnMap(headers) {
  const cols = {}
  ;(headers ?? []).forEach((h, i) => {
    const t = String(h ?? '').trim()
    if (!t) return
    for (const key of ['balance', 'debit', 'credit', 'date', 'amount', 'description']) {
      if (cols[key] === undefined && HEADER[key].test(t)) {
        cols[key] = i
        break
      }
    }
  })
  return cols
}

const stripTokens = (line) =>
  line
    .replace(/\(?[-−+]?\s?(?:CA)?\$\s?[-−]?\d[\d,.\s\u00a0\u202f]*\)?/g, ' ')
    .replace(/\(?[-−+]?\d[\d\s\u00a0\u202f]*,\d{2}\s?\$\)?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Amounts in an item, ignoring the ones labelled as a running balance. */
function itemAmounts(text) {
  const t = String(text ?? '')
  return findMoney(t).filter((m) => !BALANCE_LABEL.test(t.slice(Math.max(0, m.index - 14), m.index)))
}

function signHint(amountClasses) {
  const s = (amountClasses ?? []).join(' ').toLowerCase()
  if (/credit|positive|deposit|income|incoming|green|crédit|entr/.test(s)) return '+'
  if (/debit|negative|withdraw|outgoing|red|débit|sortie/.test(s)) return '-'
  return null
}

/**
 * Read one transaction row (raw, before the sign rule) with a learned spec.
 * Returns {date, rawDescription, cents, sign, hint, pending, sourceTxId} or null.
 */
export function readTxItem(item, spec, { now = new Date() } = {}) {
  const order = spec?.dateOrder ?? 'DMY'
  const pending = /\bpending\b|\ben attente\b|\bauthori[sz]ation\b|\bautorisation\b/i.test(item.text ?? '')
  const cols = spec?.columns ?? {}
  if (item.cells && item.cells.length && (cols.date !== undefined || cols.amount !== undefined || cols.debit !== undefined)) {
    const cells = item.cells
    const dateCell = cols.date !== undefined ? cells[cols.date] : cells.find((c) => findDate(c, { now, order }))
    const d = findDate(dateCell ?? '', { now, order })
    if (!d) return null
    let cents = null
    let sign = null
    if (cols.debit !== undefined || cols.credit !== undefined) {
      const debit = cols.debit !== undefined ? findMoney(cells[cols.debit] ?? '', { bare: true })[0] : null
      const credit = cols.credit !== undefined ? findMoney(cells[cols.credit] ?? '', { bare: true })[0] : null
      if (debit && debit.cents > 0) {
        cents = debit.cents
        sign = '-'
      } else if (credit && credit.cents > 0) {
        cents = credit.cents
        sign = '+'
      } else if (debit || credit) {
        cents = 0
        sign = '+'
      }
    } else if (cols.amount !== undefined) {
      const m = findMoney(cells[cols.amount] ?? '', { bare: true })[0]
      if (m) {
        cents = m.cents
        sign = m.sign
      }
    }
    if (cents === null) return null
    let desc = cols.description !== undefined ? cells[cols.description] : ''
    if (!desc) {
      const skip = new Set([cols.date, cols.amount, cols.debit, cols.credit, cols.balance].filter((x) => x !== undefined))
      desc = cells.filter((c, i) => !skip.has(i) && /[A-Za-zÀ-ÿ]/.test(c) && !findDate(c, { now, order })).sort((a, b) => b.length - a.length)[0] ?? ''
    }
    desc = String(desc).replace(/\s+/g, ' ').trim()
    if (!desc) return null
    return { date: d.iso, rawDescription: desc, cents, sign, hint: signHint(item.amountClasses), pending, sourceTxId: item.sourceTxId || null }
  }
  // List / card layout: lines of text.
  const lines = item.lines?.length ? item.lines : String(item.text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const text = lines.join('\n')
  const d = findDate(text, { now, order })
  if (!d) return null
  const amounts = itemAmounts(text)
  if (!amounts.length) return null
  const m = amounts[0]
  const clean = (l) =>
    stripTokens(l.replace(d.raw, ' '))
      .replace(/\b\d{1,2}:\d{2}(\s?[AP]\.?M\.?)?/gi, ' ')
      .replace(/(\s*[•·|]\s*)+/g, ' · ')
      .replace(/^[•·|\-–\s]+|[•·|\-–\s]+$/g, '')
      .trim()
  const usable = (l) => /[A-Za-zÀ-ÿ]{2}/.test(l) && !/^(pending|en attente|posted|completed|complété|solde|balance|available|disponible)\s*:?$/i.test(l)
  // Prefer a line that holds neither the date nor an amount (the description line).
  const plain = lines.filter((l) => !l.includes(d.raw) && !findMoney(l).length).map(clean).filter(usable)
  const descLine = (plain.length ? plain : lines.map(clean).filter(usable)).sort((a, b) => b.length - a.length)[0]
  if (!descLine) return null
  return { date: d.iso, rawDescription: descLine.replace(/\s*[•·]\s*/g, ' · ').replace(/\s+/g, ' '), cents: m.cents, sign: m.sign, hint: signHint(item.amountClasses), pending, sourceTxId: item.sourceTxId || null }
}

/**
 * Decide what an unsigned amount means on this page.
 *   columns      separate withdrawal / deposit columns: the column decides
 *   plus-is-in   some amounts show "+", none show "-": plain = money out (KOHO style)
 *   minus-is-out some amounts show "-" or "(…)": plain = money in
 *   hints        no signs, but the amount elements carry credit/debit classes
 *   unsigned     nothing tells: plain = money out, flagged uncertain
 */
export function decideSignRule(raws, columns = {}) {
  if (columns.debit !== undefined || columns.credit !== undefined) return { signRule: 'columns', signUncertain: false }
  const plus = raws.some((r) => r.sign === '+')
  const minus = raws.some((r) => r.sign === '-')
  if (minus) return { signRule: 'minus-is-out', signUncertain: false }
  if (plus) return { signRule: 'plus-is-in', signUncertain: false }
  if (raws.some((r) => r.hint)) return { signRule: 'hints', signUncertain: false }
  return { signRule: 'unsigned', signUncertain: true }
}

/** Signed cents (negative = money out) from a raw row and the learned rule. */
export function signedCents(raw, signRule, { liability = false } = {}) {
  let sign = raw.sign
  if (!sign && signRule === 'hints') sign = raw.hint
  if (!sign) sign = signRule === 'minus-is-out' ? '+' : '-'
  let v = sign === '-' ? -raw.cents : raw.cents
  // Card and loan pages list purchases as plain amounts and payments as negative/CR:
  // with "minus-is-out" a plain purchase would read as money in, so flip it.
  if (liability && signRule === 'minus-is-out') v = -v
  return v === 0 ? 0 : v
}

function scoreTxGroup(group, { now }) {
  const cols = columnMap(group.headers)
  const order = decideDateOrder(group.items.map((i) => i.text), '').order
  const spec = { columns: cols, dateOrder: order }
  let ok = 0
  for (const it of group.items) if (readTxItem(it, spec, { now })) ok++
  const total = group.items.length
  return { ok, ratio: total ? ok / total : 0, cols }
}

/**
 * Find the transaction rows on a page. Returns a spec
 *   {row, layout, columns, signRule, signUncertain, dateOrder, dateOrderUncertain, matched}
 * or null when the page has no recognizable transaction rows.
 */
export function learnTransactions(snapshot, { now = new Date() } = {}) {
  let best = null
  for (const g of snapshot.groups ?? []) {
    if (!g.items?.length) continue
    const { ok, ratio, cols } = scoreTxGroup(g, { now })
    if (ok < 1 || ratio < 0.5) continue
    if (ok < 2 && !g.items[0].cells) continue
    const table = !!g.items[0].cells && Object.keys(cols).length > 0
    const score = ok * ratio + (table ? 1 : 0)
    if (!best || score > best.score) best = { g, ok, ratio, cols, score, table }
  }
  if (!best) return null
  const { order, uncertain } = decideDateOrder(best.g.items.map((i) => i.text), snapshot.lang)
  const spec = { row: best.g.selector, layout: best.table ? 'table' : 'list', columns: best.cols, headers: best.g.headers ?? [], dateOrder: order, dateOrderUncertain: uncertain }
  const raws = best.g.items.map((it) => readTxItem(it, spec, { now })).filter(Boolean)
  return { ...spec, ...decideSignRule(raws, best.cols), matched: raws.length }
}

const stripMask = (s) => String(s ?? '').replace(/(\*+|•+|x{2,}|\.{3}|…)\s?\d{2,4}\b/gi, '').replace(/\s+/g, ' ').trim()

function accountName(item, cols) {
  if (item.cells && item.cells.length) {
    const c = cols.description !== undefined ? item.cells[cols.description] : item.cells.find((x) => /[A-Za-zÀ-ÿ]{3}/.test(x) && !findMoney(x).length)
    if (c) return stripMask(c)
  }
  const lines = item.lines?.length ? item.lines : String(item.text ?? '').split('\n')
  return (
    lines
      .map((l) => stripMask(stripTokens(l)))
      .find((l) => /[A-Za-zÀ-ÿ]{3}/.test(l) && !BALANCE_LABEL.test(l) && !/^(balance|solde|available|disponible)\b/i.test(l) && l.length <= 60) ?? ''
  )
}

function accountMask(text) {
  const m = String(text ?? '').match(/(?:\*+|•+|x{2,}|\.{3}|…)\s?(\d{3,4})\b/i)
  return m ? m[1] : ''
}

/** Read one account row -> {name, mask, cents, sign, href, linkText} or null. */
export function readAccountItem(item, spec = {}) {
  const cols = spec.columns ?? {}
  let money = null
  if (item.cells && cols.balance !== undefined) money = findMoney(item.cells[cols.balance] ?? '', { bare: true })[0] ?? null
  if (!money) {
    const t = item.text ?? ''
    const all = findMoney(t)
    money = all.find((m) => BALANCE_LABEL.test(t.slice(Math.max(0, m.index - 20), m.index))) ?? all[0] ?? null
  }
  const name = accountName(item, cols).replace(/\s+/g, ' ').trim()
  if (!name) return null
  return { name, mask: accountMask(item.text), cents: money ? money.cents : null, sign: money ? money.sign : null, href: item.href || '', linkText: item.linkText || '' }
}

/**
 * Find the accounts list on a page (repeated rows or cards with a name and a
 * balance, no transaction date). `exclude` is the transaction row selector.
 * Returns {row, columns, matched} or null.
 */
export function learnAccounts(snapshot, { exclude = '', now = new Date() } = {}) {
  let best = null
  for (const g of snapshot.groups ?? []) {
    if (!g.items?.length || g.selector === exclude) continue
    const cols = columnMap(g.headers)
    let ok = 0
    let links = 0
    let words = 0
    for (const it of g.items) {
      if (PROMO.test(it.text ?? '')) continue
      if (findDate(it.text ?? '', { now }) && !/as of|au \d|en date du/i.test(it.text ?? '')) continue
      const a = readAccountItem(it, { columns: cols })
      if (!a || a.cents === null) continue
      ok++
      if (isSafeAccountLink(it)) links++
      if (ACCOUNT_WORDS.test(it.text ?? '')) words++
    }
    if (!ok) continue
    const ratio = ok / g.items.length
    if (ratio < 0.5) continue
    const score = ok * ratio + links + words * 1.5
    if (!best || score > best.score) best = { g, cols, ok, score }
  }
  if (!best) return null
  return { row: best.g.selector, columns: best.cols, matched: best.ok }
}

function slug(s) {
  return (
    String(s ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'account'
  )
}

export function accountClassOf(name) {
  const n = String(name ?? '')
  if (/visa|mastercard|amex|american express|credit card|carte de crédit|carte de credit|line of credit|marge de crédit|marge de credit|mortgage|hypoth|loan|prêt|pret\b/i.test(n)) {
    return { cls: 'liability', type: 'credit', subtype: /visa|mastercard|amex|american express|card|carte/i.test(n) ? 'credit card' : 'loan' }
  }
  if (/tfsa|celi\b|rrsp|reer|fhsa|celiapp|resp|reee|invest|placement|brokerage|courtage/i.test(n)) return { cls: 'investment', type: 'investment', subtype: (n.match(/tfsa|rrsp|fhsa|resp|celi|reer/i)?.[0] ?? 'investment').toLowerCase() }
  return { cls: 'cash', type: 'depository', subtype: /sav|épargne|epargne/i.test(n) ? 'savings' : 'checking' }
}

/** A short stable hash (used for account ids when two accounts share a name and mask). */
export function shortHash(s) {
  return createHash('sha256').update(String(s)).digest('hex').slice(0, 8)
}

/** LinkedAccount for the server/UI from a read account row. */
export function toLinkedAccount(bank, raw, usedIds = new Set()) {
  const base = `${bank.id}:${slug(raw.name)}${raw.mask ? `-${raw.mask}` : ''}`
  let id = base
  let n = 2
  while (usedIds.has(id)) id = `${base}-${n++}`
  usedIds.add(id)
  const k = accountClassOf(raw.name)
  let balance = null
  if (raw.cents !== null && raw.cents !== undefined) {
    const v = raw.cents / 100
    balance = k.cls === 'liability' ? (raw.sign === '+' ? -v : v) : raw.sign === '-' ? -v : v
  }
  return {
    id,
    institution: bank.name,
    institutionId: bank.id,
    name: raw.name,
    class: k.cls,
    type: k.type,
    subtype: k.subtype,
    mask: raw.mask ?? '',
    currency: 'CAD',
    balance,
    available: balance,
    limitEstimate: null,
    apr: null,
    nextPaymentDue: null,
    minimumPayment: null,
  }
}
