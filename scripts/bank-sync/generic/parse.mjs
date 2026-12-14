/**
 * Bank-agnostic text parsing for the generic auto-connect provider: money amounts
 * (English and French Canadian formats) and dates (English and French). Pure
 * functions, no browser, tested in test/bank-sync-generic.test.mjs.
 */
import { daysAgoISO, todayISO } from '../shared.mjs'

const SPACES = /[\s\u00a0\u202f\u2009]/g

/**
 * Money tokens in a piece of text. Recognises
 *   $1,234.56  -$12.34  $-12.34  +$12.34  ($5.00)  −$3.50  CA$12.00  $12.00 CAD
 *   1 234,56 $  -1 234,56 $  1234,56$  (5,00 $)  12.34 CR / 12.34 DR
 * With {bare: true} (a table column known to hold amounts) "1,234.56" and
 * "1 234,56" without a currency sign count too.
 */
const EN = String.raw`\(?[-−+]?\s?(?:CA|C)?\$\s?[-−]?\d{1,3}(?:[,\u00a0\u202f ]?\d{3})*(?:\.\d{2})?\)?(?:\s?(?:CAD|CR|DR))?`
const FR = String.raw`\(?[-−+]?\s?\d{1,3}(?:[\u00a0\u202f ]?\d{3})*,\d{2}\s?\$\)?(?:\s?(?:CAD|CR|DR))?`
const BARE = String.raw`\(?[-−+]?\s?\d{1,3}(?:(?:,\d{3})*\.\d{2}|(?:[\u00a0\u202f ]\d{3})*,\d{2}|\d*[.,]\d{2})\)?(?:\s?(?:CR|DR))?`

export function findMoney(text, { bare = false } = {}) {
  const t = String(text ?? '')
  const re = new RegExp(bare ? `${FR}|${EN}|${BARE}` : `${FR}|${EN}`, 'g')
  const out = []
  for (const m of t.matchAll(re)) {
    const token = m[0].trim()
    // "$" alone or a bare integer with $ but no cents is still money ("$1,200"); a lone number is not.
    if (!/\d/.test(token)) continue
    const parsed = parseMoney(token, { bare })
    if (parsed) out.push({ ...parsed, token, index: m.index })
  }
  return out
}

/**
 * Parse one money token -> {cents, sign} where sign is '-', '+' or null (no sign
 * shown — the meaning depends on the bank's convention, decided by the caller).
 * cents is always the absolute value. Returns null for anything that is not money.
 */
export function parseMoney(token, { bare = false } = {}) {
  let t = String(token ?? '').trim().replace(/\u2212/g, '-')
  if (!t) return null
  const hasCurrency = /\$|CAD/.test(t)
  if (!hasCurrency && !bare) return null
  let sign = null
  if (/\bCR$/i.test(t)) {
    sign = '+'
    t = t.replace(/\s?CR$/i, '')
  } else if (/\bDR$/i.test(t)) {
    sign = '-'
    t = t.replace(/\s?DR$/i, '')
  }
  t = t.replace(/\s?CAD$/i, '').trim()
  if (/^\(.*\)$/.test(t)) {
    sign = '-'
    t = t.slice(1, -1).trim()
  }
  t = t.replace(/(?:CA|C)?\$/g, '').replace(SPACES, '')
  if (t.startsWith('-')) {
    sign = '-'
    t = t.slice(1)
  } else if (t.startsWith('+')) {
    sign = '+'
    t = t.slice(1)
  }
  if (t.startsWith('-')) {
    sign = '-'
    t = t.slice(1)
  }
  let number
  if (/^\d+(?:,\d{3})*(?:\.\d{2})?$/.test(t)) number = t.replace(/,/g, '')
  else if (/^\d+,\d{2}$/.test(t)) number = t.replace(',', '.')
  else if (/^\d+\.\d{2}$/.test(t)) number = t
  else return null
  const n = Number(number)
  if (!Number.isFinite(n)) return null
  return { cents: Math.round(n * 100), sign }
}

const MONTHS = {
  jan: 0, janv: 0, janvier: 0, january: 0,
  feb: 1, fev: 1, fevr: 1, fevrier: 1, february: 1,
  mar: 2, mars: 2, march: 2,
  apr: 3, avr: 3, avril: 3, april: 3,
  may: 4, mai: 4,
  jun: 5, juin: 5, june: 5,
  jul: 6, juil: 6, juillet: 6, july: 6,
  aug: 7, aou: 7, aout: 7, august: 7,
  sep: 8, sept: 8, septembre: 8, september: 8,
  oct: 9, octobre: 9, october: 9,
  nov: 10, novembre: 10, november: 10,
  dec: 11, decembre: 11, december: 11,
}

function monthIndex(word) {
  const w = String(word ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.$/, '')
  if (w in MONTHS) return MONTHS[w]
  return null
}

const pad = (n) => String(n).padStart(2, '0')

function ymd(y, m, d) {
  if (m < 0 || m > 11 || d < 1 || d > 31) return null
  const iso = `${y}-${pad(m + 1)}-${pad(d)}`
  const check = new Date(`${iso}T12:00:00Z`)
  return check.getUTCMonth() === m ? iso : null
}

function inferYear(m, d, now) {
  let year = new Date(now).getFullYear()
  const candidate = ymd(year, m, d)
  if (candidate && candidate > todayISO(now)) year -= 1
  return ymd(year, m, d)
}

const MONTH_WORD = String.raw`[A-Za-zÀ-ÿ]{3,9}\.?`

/** Date patterns, most specific first. Each returns {regex, parse(match, now, order)}. */
const DATE_PATTERNS = [
  { re: /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/, parse: (m) => ymd(+m[1], +m[2] - 1, +m[3]) },
  {
    re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/,
    parse: (m, _now, order) => {
      const a = +m[1]
      const b = +m[2]
      if (order === 'MDY') return ymd(+m[3], a - 1, b)
      return ymd(+m[3], b - 1, a)
    },
    numeric: true,
  },
  { re: new RegExp(String.raw`\b(${MONTH_WORD})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`), parse: (m) => (monthIndex(m[1]) === null ? null : ymd(+m[3], monthIndex(m[1]), +m[2])) },
  { re: new RegExp(String.raw`\b(\d{1,2})(?:er)?\s+(${MONTH_WORD})\s+(\d{4})\b`), parse: (m) => (monthIndex(m[2]) === null ? null : ymd(+m[3], monthIndex(m[2]), +m[1])) },
  { re: new RegExp(String.raw`\b(${MONTH_WORD})\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*[:,]?\s*\d{4})`), parse: (m, now) => (monthIndex(m[1]) === null ? null : inferYear(monthIndex(m[1]), +m[2], now)) },
  { re: new RegExp(String.raw`\b(\d{1,2})(?:er)?\s+(${MONTH_WORD})(?!\s*\d)`), parse: (m, now) => (monthIndex(m[2]) === null ? null : inferYear(monthIndex(m[2]), +m[1], now)) },
]

/**
 * First date found in the text -> {iso, numeric, raw, index} or null.
 * Supports 2026-12-05, 2026/12/05, 05/12/2026 (order from `order`: 'DMY' default or 'MDY'),
 * "Dec 5, 2026", "December 5 2026", "5 déc. 2026", "5 décembre 2026", "Dec 5" / "5 déc."
 * (no year: current year, minus one if that would be in the future),
 * Today / Yesterday / Aujourd'hui / Hier.
 */
export function findDate(text, { now = new Date(), order = 'DMY' } = {}) {
  const t = String(text ?? '')
  let best = null
  for (const p of DATE_PATTERNS) {
    // Every match, not just the first: "Downtown 4" must not hide "Nov 26" further on.
    for (const m of t.matchAll(new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g'))) {
      const iso = p.parse(m, now, order)
      if (!iso) continue
      if (!best || m.index < best.index) best = { iso, numeric: !!p.numeric, raw: m[0], index: m.index }
      break
    }
  }
  if (best) return best
  const rel = t.match(/\b(today|yesterday|aujourd['’]hui|hier)\b/i)
  if (rel) {
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const w = rel[1].toLowerCase()
    const iso = w === 'today' || w.startsWith('aujourd') ? todayISO(day) : daysAgoISO(1, day)
    return { iso, numeric: false, raw: rel[0], index: rel.index }
  }
  return null
}

/**
 * Decide DMY vs MDY for numeric dates seen on one page: a first part above 12 proves
 * DMY, a second part above 12 proves MDY. If nothing proves it, fall back to the
 * page language (fr -> DMY, otherwise MDY) and report it as uncertain.
 */
export function decideDateOrder(texts, lang = '') {
  let dmy = false
  let mdy = false
  for (const s of texts ?? []) {
    for (const m of String(s).matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
      if (+m[1] > 12) dmy = true
      if (+m[2] > 12) mdy = true
    }
  }
  if (dmy && !mdy) return { order: 'DMY', uncertain: false }
  if (mdy && !dmy) return { order: 'MDY', uncertain: false }
  return { order: /^fr/i.test(lang) ? 'DMY' : 'MDY', uncertain: true }
}
