/**
 * Shared Keychain sign-in helpers for local bank-sync providers.
 *
 * The password is read from the macOS Keychain in this (Node) process and only
 * ever typed into the dedicated sync browser. It is never logged.
 *
 * 2FA: when a challenge is detected, the provider posts a request to the local
 * Levels server (POST /api/keychain/<bankId>/twofa); the app shows a prompt,
 * the user submits the code, and the provider polls GET until it is consumed
 * (DELETE also clears the pending request). Codes are never logged here.
 */
import { getKeychainCredentials } from '../keychain.mjs'
import { report } from './progress.mjs'

const USERNAME_SELECTORS = [
  'input[autocomplete="username"]',
  'input[autocomplete="email"]',
  'input[type="email"]',
  'input[name*="user" i]:not([type="hidden"])',
  'input[id*="user" i]:not([type="hidden"])',
  'input[name*="email" i]:not([type="hidden"])',
  'input[id*="email" i]:not([type="hidden"])',
  'input[name="card"]:not([type="hidden"])',
]

const SUBMIT_SELECTORS = [
  'button[type="submit"]',
  'input[type="submit"]',
  'button:has-text("Sign in")',
  'button:has-text("Log in")',
  'button:has-text("Login")',
  'button:has-text("Continuer")',
  'button:has-text("Se connecter")',
]

/** Visible form inputs on the current page (login/challenge detection). */
export async function formSnapshot(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
    }
    const inputs = [...document.querySelectorAll('input')].filter(visible).map((el) => ({
      type: (el.getAttribute('type') || 'text').toLowerCase(),
      name: el.getAttribute('name') || '',
      id: el.id || '',
      autocomplete: el.getAttribute('autocomplete') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      placeholder: el.getAttribute('placeholder') || '',
      inputMode: el.getAttribute('inputmode') || '',
      maxLength: el.maxLength > 0 ? el.maxLength : null,
    }))
    const text = document.body?.innerText?.slice(0, 4000) || ''
    return { inputs, text }
  }).catch(() => ({ inputs: [], text: '' }))
}

function isGenericCodeInput(input) {
  const haystack = `${input.type} ${input.name} ${input.id} ${input.autocomplete} ${input.ariaLabel} ${input.placeholder} ${input.inputMode}`.toLowerCase()
  // A dedicated digit-code field, never the password box.
  if (input.type === 'password') return false
  if (input.type === 'tel' || input.type === 'number' || /one-time-code|otp|verification|verify|2fa|code/.test(haystack)) return true
  // Six single-character boxes are a common challenge shape.
  return input.maxLength === 1
}

export function detectTwofaChallenge(snapshot) {
  if (!snapshot) return false
  const codeInputs = (snapshot.inputs ?? []).filter(isGenericCodeInput)
  if (!codeInputs.length) return false
  const text = snapshot.text ?? ''
  return /verification|verify|one-time|one time|two-factor|two factor|2fa|authenticator|security code|confirmation code|authentication code/i.test(text)
    || codeInputs.some((input) => /one-time-code|otp|verification|2fa|code/i.test(`${input.name} ${input.id} ${input.autocomplete} ${input.ariaLabel}`))
    || codeInputs.filter((input) => input.maxLength === 1).length >= 4
}

async function firstVisible(page, selectors) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first()
    if ((await loc.count().catch(() => 0)) > 0 && (await loc.isVisible({ timeout: 500 }).catch(() => false))) return loc
  }
  return null
}

/** Fill username + password from the Keychain and (best-effort) submit. Returns true if a password was filled. */
export async function autofillFromKeychain(page, bankId, { submit = true } = {}) {
  let creds = null
  try {
    creds = await getKeychainCredentials(bankId)
  } catch {
    return false
  }
  if (!creds?.username || !creds?.password) return false
  try {
    await page.waitForSelector('input[type="password"]', { timeout: 10_000 }).catch(() => {})
    const userLoc = await firstVisible(page, USERNAME_SELECTORS)
    if (userLoc) await userLoc.fill(creds.username)
    const passLoc = page.locator('input[type="password"]').first()
    if ((await passLoc.count().catch(() => 0)) === 0) return false
    await passLoc.fill(creds.password)
    if (submit) {
      const btn = await firstVisible(page, SUBMIT_SELECTORS)
      if (btn) await btn.click({ timeout: 5_000 }).catch(() => {})
    }
    return true
  } catch {
    return false
  }
}

function levelsPort() {
  const n = Number(process.env.LEVELS_API_PORT ?? 8787)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 8787
}

async function twofaApi(bankId, method, body) {
  const res = await fetch(`http://127.0.0.1:${levelsPort()}/api/keychain/${encodeURIComponent(bankId)}/twofa`, {
    method,
    headers: body ? { 'x-levels': '1', 'content-type': 'application/json' } : { 'x-levels': '1' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return res.json().catch(() => ({}))
}

/**
 * Ask the Levels UI for a 2FA code and wait for the user to submit it.
 * Returns the code, or null on timeout / when the server is unavailable.
 * The endpoint is one-shot: a successful poll consumes the pending request.
 */
export async function requestTwofaCode(bankId, { timeoutMs = 120_000, pollMs = 2_000, fetchImpl = fetch } = {}) {
  const call = async (method, body) => {
    const res = await fetchImpl(`http://127.0.0.1:${levelsPort()}/api/keychain/${encodeURIComponent(bankId)}/twofa`, {
      method,
      headers: body ? { 'x-levels': '1', 'content-type': 'application/json' } : { 'x-levels': '1' },
      body: body ? JSON.stringify(body) : undefined,
    })
    return res.json().catch(() => ({}))
  }
  try {
    await call('POST')
  } catch {
    return null
  }
  report('two-factor', 'Waiting for a 2FA code in Levels…')
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline) {
      const data = await call('GET').catch(() => ({}))
      if (data?.code && /^\d{4,8}$/.test(String(data.code))) {
        await call('DELETE').catch(() => {})
        return String(data.code)
      }
      await new Promise((r) => setTimeout(r, pollMs))
    }
  } finally {
    // Clear a stale request so the UI prompt disappears on timeout/cancel.
    await call('DELETE').catch(() => {})
  }
  return null
}

async function fillCode(page, code) {
  // Six-box challenges: one digit per box.
  const boxes = page.locator('input[maxlength="1"]')
  const boxCount = await boxes.count().catch(() => 0)
  if (boxCount >= 4 && code.length > 1) {
    for (let i = 0; i < Math.min(boxCount, code.length); i++) {
      await boxes.nth(i).fill(code[i]).catch(() => {})
    }
    return true
  }
  const selectors = [
    'input[autocomplete="one-time-code"]',
    'input[name*="otp" i]',
    'input[id*="otp" i]',
    'input[name*="code" i]',
    'input[id*="code" i]',
    'input[inputmode="numeric"]',
    'input[type="tel"]',
    'input[type="number"]',
  ]
  const loc = await firstVisible(page, selectors)
  if (!loc) return false
  await loc.fill(code)
  return true
}

async function clickContinue(page) {
  const selectors = [
    'button[type="submit"]',
    'input[type="submit"]',
    'button:has-text("Verify")',
    'button:has-text("Submit")',
    'button:has-text("Continue")',
    'button:has-text("Confirmer")',
    'button:has-text("Valider")',
    'button:has-text("Vérifier")',
  ]
  const btn = await firstVisible(page, selectors)
  if (btn) await btn.click({ timeout: 5_000 }).catch(() => {})
}

/**
 * If the current page shows a 2FA challenge, request the code from the UI,
 * type it into the challenge field, and submit. Returns true when a code was
 * submitted. Failures are non-fatal: headed runs simply fall back to the
 * manual flow (the caller keeps waiting for sign-in).
 */
export async function handleTwofaChallenge(page, bankId, { timeoutMs = 120_000, fetchImpl } = {}) {
  const snap = await formSnapshot(page)
  if (!detectTwofaChallenge(snap)) return false
  const code = await requestTwofaCode(bankId, { timeoutMs, ...(fetchImpl ? { fetchImpl } : {}) }).catch(() => null)
  if (!code) return false
  try {
    if (!(await fillCode(page, code))) return false
    await clickContinue(page)
    return true
  } catch {
    return false
  }
}

/** Convenience for providers: autofill once, then resolve any visible 2FA challenge. */
export async function tryKeychainSignIn(page, bankId, opts = {}) {
  const filled = await autofillFromKeychain(page, bankId).catch(() => false)
  if (filled) report('signing-in', 'Filled the sign-in form from the macOS Keychain.')
  // Give the bank a moment to answer the submit with a 2FA challenge.
  if (filled) await page.waitForTimeout(1_500).catch(() => {})
  const twofa = await handleTwofaChallenge(page, bankId, opts).catch(() => false)
  return { filled, twofa }
}
