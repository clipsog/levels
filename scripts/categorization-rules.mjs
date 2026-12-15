/**
 * Local categorization rules — stored in a local JSON file (not in the vault).
 * Provides baseline merchant/description -> category mappings that supplement
 * the built-in categorize() function. User overrides in the vault always win.
 *
 * File location: data/categorization-rules.json (gitignored)
 * Format:
 * {
 *   "merchantRules": { "merchant name": "PLAID_PRIMARY" },
 *   "descriptionRules": { "keyword": "PLAID_PRIMARY" }
 * }
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const RULES_FILE = path.join(ROOT, 'data', 'categorization-rules.json')

const DEFAULT_RULES = {
  merchantRules: {},
  descriptionRules: {},
}

function loadRules() {
  if (!existsSync(RULES_FILE)) {
    return DEFAULT_RULES
  }
  try {
    const content = readFileSync(RULES_FILE, 'utf8')
    const parsed = JSON.parse(content)
    return {
      merchantRules: parsed.merchantRules ?? {},
      descriptionRules: parsed.descriptionRules ?? {},
    }
  } catch {
    return DEFAULT_RULES
  }
}

export function saveRules(rules) {
  mkdirSync(path.dirname(RULES_FILE), { recursive: true })
  writeFileSync(RULES_FILE, JSON.stringify(rules, null, 2) + '\n')
}

export function getRules() {
  return loadRules()
}

export function addMerchantRule(merchant, plaidPrimary) {
  const rules = loadRules()
  rules.merchantRules[merchant.toLowerCase().trim()] = plaidPrimary.toUpperCase()
  saveRules(rules)
}

export function addDescriptionRule(keyword, plaidPrimary) {
  const rules = loadRules()
  rules.descriptionRules[keyword.toLowerCase().trim()] = plaidPrimary.toUpperCase()
  saveRules(rules)
}

export function removeMerchantRule(merchant) {
  const rules = loadRules()
  delete rules.merchantRules[merchant.toLowerCase().trim()]
  saveRules(rules)
}

export function removeDescriptionRule(keyword) {
  const rules = loadRules()
  delete rules.descriptionRules[keyword.toLowerCase().trim()]
  saveRules(rules)
}

/**
 * Apply local categorization rules to a description and merchant.
 * Returns { primary, detailed, confidence } or null if no rule matches.
 * This is called before the built-in categorize() function.
 */
export function applyLocalRules(description, merchant, amountCents) {
  const rules = loadRules()
  const desc = description.toLowerCase().trim()
  const merch = merchant.toLowerCase().trim()

  // Check merchant rules first (more specific)
  for (const [pattern, primary] of Object.entries(rules.merchantRules)) {
    if (merch.includes(pattern) || pattern.includes(merch)) {
      return { primary, detailed: description.slice(0, 80), confidence: 'medium' }
    }
  }

  // Check description rules
  for (const [pattern, primary] of Object.entries(rules.descriptionRules)) {
    if (desc.includes(pattern)) {
      // For transfers, respect the sign
      if (primary === 'TRANSFER_IN' || primary === 'TRANSFER_OUT') {
        const adjustedPrimary = amountCents < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN'
        return { primary: adjustedPrimary, detailed: description.slice(0, 80), confidence: 'high' }
      }
      return { primary, detailed: description.slice(0, 80), confidence: 'medium' }
    }
  }

  return null
}

/**
 * Enhanced categorize that applies local rules first, then falls back to built-in rules.
 * This replaces the categorize function in model.mjs for local bank sync.
 */
export function categorizeWithLocalRules(description, amountCents, merchant = '') {
  // First, check local rules
  const local = applyLocalRules(description, merchant, amountCents)
  if (local) return local

  // Fall back to built-in categorize (imported dynamically to avoid circular deps)
  // We replicate the logic here to avoid circular imports
  const d = description.trim().replace(/\s+/g, ' ')
  if (/e-?transfer|interac|virement/i.test(d)) {
    return { primary: amountCents < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN', detailed: d.slice(0, 80), confidence: 'high' }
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

  for (const [re, primary] of RULES) {
    if (re.test(d)) {
      const detailed = primary === 'TRANSPORTATION' && /shell|esso|petro|ultramar|gas|fuel|essence/i.test(d) ? 'GAS' : d.slice(0, 80)
      return { primary, detailed, confidence: 'medium' }
    }
  }
  return { primary: 'UNKNOWN', detailed: d.slice(0, 80), confidence: 'low' }
}