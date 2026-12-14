/**
 * Canonical transaction model shared by every bank provider.
 *
 * Every synced transaction carries these canonical fields:
 *   id             stable de-dup id: "<source>:" + 20 hex chars of
 *                  sha256(date | amount | description (trimmed, lower-cased) | accountId).
 *                  For source "koho" this is exactly the id KOHO used before the
 *                  model existed, so already stored KOHO transactions are not duplicated.
 *   accountId      the provider's account id
 *   date           YYYY-MM-DD
 *   amountCents    integer, negative = money out, positive = money in
 *   currency       ISO code, CAD unless the bank says otherwise
 *   merchant       cleaned-up display name
 *   rawDescription the description exactly as the bank showed it (whitespace collapsed)
 *   category       { primary, detailed, confidence } (Plaid primaries, see src/linked.ts)
 *   source         provider id ("koho", "td", ...)
 *   sourceTxId     the bank's own transaction id when the page exposes one, else null
 *
 * For the server and the UI (server/linked.mjs, src/linked.ts) the same object also
 * carries the LinkedTx fields derived from the canonical ones: amount (dollars),
 * class, direction, name, description, pending. One object, no second copy.
 *
 * Known limit: two transactions on the same account, same day, same amount and same
 * description get the same id and collapse into one (same as KOHO before).
 */
import { sha256Hex } from './shared.mjs'

export const CANONICAL_FIELDS = ['id', 'accountId', 'date', 'amountCents', 'currency', 'merchant', 'rawDescription', 'category', 'source', 'sourceTxId']

/** Dollars (number) -> integer cents, without float drift ("12.34" * 100 = 1233.9999…). */
export function toCents(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return null
  return Math.round(n * 100) || 0
}

export function fromCents(cents) {
  const v = Math.round(Number(cents)) / 100
  return v === 0 ? 0 : v
}

export function cleanDescription(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ')
}

/** "TIM HORTONS #1234" -> "TIM HORTONS", "STM 0042" -> "STM". Never returns empty. */
export function cleanMerchant(description) {
  const d = cleanDescription(description)
  const m = d
    .replace(/#\d+.*$/, '')
    .replace(/\s+\d{4}$/, '')
    .trim()
  return m || d
}

/** The stable de-dup id. Same inputs, same id — a re-sync adds nothing. */
export function canonicalTxId(source, accountId, { date, amountCents, rawDescription }) {
  const key = [date, fromCents(amountCents).toFixed(2), cleanDescription(rawDescription).toLowerCase(), accountId].join('|')
  return `${source}:${sha256Hex(key).slice(0, 20)}`
}

const RULES = [
  [/payroll|salary|direct dep|employer|paie|salaire/i, 'INCOME'],
  [/interest|intérêt|interet/i, 'INCOME'],
  [/tim hortons|starbucks|mcdonald|restaurant|caf[eé]|coffee|pizza|burger|sushi|grocery|épicerie|epicerie|loblaws|metro|iga|sobeys|maxi|provigo|food/i, 'FOOD_AND_DRINK'],
  [/shell|esso|petro|ultramar|gas|fuel|essence/i, 'TRANSPORTATION'],
  [/uber|lyft|taxi|stm|transit|opus/i, 'TRANSPORTATION'],
  [/amazon|walmart|costco|dollarama|canadian tire/i, 'GENERAL_MERCHANDISE'],
  [/netflix|spotify|disney|prime video|apple\.com\/bill/i, 'ENTERTAINMENT'],
  [/hydro|bell|rogers|videotron|vidéotron|fizz|internet|phone|mobile/i, 'RENT_AND_UTILITIES'],
  [/pharmaprix|shoppers|jean coutu|pharmac/i, 'MEDICAL'],
  [/gym|fitness/i, 'PERSONAL_CARE'],
  [/insurance|assurance/i, 'GENERAL_SERVICES'],
  [/bank fee|service fee|frais (de service|bancaires|mensuels)|monthly fee/i, 'BANK_FEES'],
]

/** Bank-agnostic category from the description and the sign. Unknown -> UNKNOWN ("Other" in the UI). */
export function categorize(description, amountCents) {
  const d = cleanDescription(description)
  if (/e-?transfer|interac|virement/i.test(d)) {
    return { primary: amountCents < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN', detailed: d.slice(0, 80), confidence: 'high' }
  }
  for (const [re, primary] of RULES) {
    if (re.test(d)) {
      const detailed = primary === 'TRANSPORTATION' && /shell|esso|petro|ultramar|gas|fuel|essence/i.test(d) ? 'GAS' : d.slice(0, 80)
      return { primary, detailed, confidence: 'medium' }
    }
  }
  return { primary: 'UNKNOWN', detailed: d.slice(0, 80), confidence: 'low' }
}

/**
 * Build one transaction in the canonical model (plus its LinkedTx view).
 * Returns null when a required field is missing — skipped and counted, never guessed.
 */
export function makeTransaction({ source, accountId, date, amountCents, currency = 'CAD', rawDescription, merchant, category, pending = false, sourceTxId = null, cls = 'cash' }) {
  const description = cleanDescription(rawDescription)
  if (!source || !accountId || !/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '')) || !Number.isInteger(amountCents) || !description) return null
  const amount = fromCents(amountCents)
  return {
    // canonical
    id: canonicalTxId(source, accountId, { date, amountCents, rawDescription: description }),
    accountId,
    date,
    amountCents,
    currency: String(currency || 'CAD').toUpperCase(),
    merchant: merchant ? cleanDescription(merchant) : cleanMerchant(description),
    rawDescription: description,
    category: category ?? categorize(description, amountCents),
    source,
    sourceTxId: sourceTxId == null || sourceTxId === '' ? null : String(sourceTxId),
    // LinkedTx view for the server and the UI
    class: cls,
    amount,
    direction: amount < 0 ? 'debit' : 'credit',
    name: description,
    description,
    pending: !!pending,
  }
}

/** True when every canonical field is present with the right type. */
export function isCanonical(tx) {
  return (
    !!tx &&
    typeof tx.id === 'string' &&
    typeof tx.accountId === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(tx.date) &&
    Number.isInteger(tx.amountCents) &&
    typeof tx.currency === 'string' &&
    typeof tx.merchant === 'string' &&
    typeof tx.rawDescription === 'string' &&
    !!tx.category &&
    typeof tx.category.primary === 'string' &&
    typeof tx.source === 'string' &&
    (tx.sourceTxId === null || typeof tx.sourceTxId === 'string')
  )
}

/** Dedupe by stable id, keeping the first copy. Returns {list, removed}. */
export function dedupeById(txs) {
  const seen = new Set()
  const list = []
  let removed = 0
  for (const t of txs ?? []) {
    if (seen.has(t.id)) {
      removed++
      continue
    }
    seen.add(t.id)
    list.push(t)
  }
  return { list, removed }
}
