import test from 'node:test'
import assert from 'node:assert/strict'
import { autofillFromKeychain, detectTwofaChallenge, handleTwofaChallenge, requestTwofaCode, tryKeychainSignIn } from '../scripts/bank-sync/keychain-login.mjs'
import { __setSpawnFn, __resetSpawnFn } from '../scripts/keychain.mjs'
import { setReporter } from '../scripts/bank-sync/progress.mjs'

setReporter(() => {})

function mockKeychain(password = 'test-password') {
  __setSpawnFn((cmd, args) => {
    const key = args.join(' ')
    const response = key.startsWith('find-generic-password')
      ? (key.includes('-w') ? { code: 0, stdout: `${password}\n`, stderr: '' } : { code: 0, stdout: '    "acct"<blob>="fixture-user@example.com"\n', stderr: '' })
      : { code: 1, stdout: '', stderr: 'unexpected keychain call' }
    return {
      stdin: { write: () => {}, end: () => {}, on: () => {} },
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
  })
}

function fakeLocator({ count = 1, visible = true, onFill } = {}) {
  return {
    first: () => fakeLocator({ count, visible, onFill }),
    count: async () => count,
    isVisible: async () => visible,
    fill: async (value) => { onFill?.(value) },
    click: async () => {},
  }
}

function fakePage({ challenge = false } = {}) {
  const filled = []
  const page = {
    filled,
    waitForTimeout: async () => {},
    waitForSelector: async () => {},
    locator: (sel) => {
      if (sel.includes('password')) return fakeLocator({ onFill: (v) => filled.push(['password', v]) })
      if (sel.includes('email') || sel.includes('user') || sel.includes('card')) return fakeLocator({ onFill: (v) => filled.push(['username', v]) })
      if (sel.includes('submit') || sel === 'button[type="submit"]') return fakeLocator({ count: 1 })
      return fakeLocator({ count: 0, visible: false })
    },
    evaluate: async () => challenge
      ? { inputs: [{ type: 'tel', name: 'otp', id: 'otp', autocomplete: 'one-time-code', ariaLabel: '', placeholder: '', inputMode: 'numeric', maxLength: 6 }], text: 'Enter your verification code' }
      : { inputs: [], text: '' },
  }
  return page
}

test('detectTwofaChallenge recognizes a code field without treating the password box as 2FA', () => {
  assert.equal(detectTwofaChallenge({ inputs: [{ type: 'tel', name: 'otp', id: '', autocomplete: 'one-time-code', ariaLabel: '', placeholder: '', inputMode: 'numeric', maxLength: 6 }], text: 'Verification code' }), true)
  assert.equal(detectTwofaChallenge({ inputs: [{ type: 'password', name: 'pw', id: '', autocomplete: '', ariaLabel: '', placeholder: '', inputMode: '', maxLength: null }], text: 'Sign in' }), false)
  assert.equal(detectTwofaChallenge({ inputs: [], text: 'Verification code' }), false)
})

test('autofillFromKeychain fills username and password from the mocked Keychain', async () => {
  mockKeychain()
  try {
    const page = fakePage()
    const ok = await autofillFromKeychain(page, 'koho')
    assert.equal(ok, true)
    assert.deepEqual(page.filled, [['username', 'fixture-user@example.com'], ['password', 'test-password']])
  } finally {
    __resetSpawnFn()
  }
})

test('autofillFromKeychain returns false without credentials instead of guessing', async () => {
  __setSpawnFn((cmd, args) => ({
    stdin: { write: () => {}, end: () => {}, on: () => {} },
    stdout: { on: (event, cb) => { if (event === 'data') cb('') } },
    stderr: { on: (event, cb) => { if (event === 'data') cb('not found') } },
    on: (event, cb) => { if (event === 'close') cb(44) },
  }))
  try {
    const page = fakePage()
    assert.equal(await autofillFromKeychain(page, 'koho'), false)
    assert.deepEqual(page.filled, [])
  } finally {
    __resetSpawnFn()
  }
})

test('requestTwofaCode posts a request, polls the UI, and consumes the submitted code once', async () => {
  const calls = []
  let gets = 0
  const fetchImpl = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', url])
    if ((init.method ?? 'GET') === 'GET') {
      gets += 1
      // First poll: still waiting for the user. From the second poll on, the
      // UI has submitted the code (GET then reports it, DELETE consumes it).
      const submitted = gets > 1
      return { ok: true, json: async () => ({ ok: true, pending: !submitted, ...(submitted ? { code: '482913' } : {}) }) }
    }
    return { ok: true, json: async () => ({ ok: true }) }
  }
  const code = await requestTwofaCode('koho', { timeoutMs: 5_000, pollMs: 1, fetchImpl })
  assert.equal(code, '482913')
  // Success DELETE in the loop + the finally-block cleanup DELETE (idempotent).
  assert.deepEqual(calls.map(([m]) => m), ['POST', 'GET', 'GET', 'DELETE', 'DELETE'])
  assert.ok(calls.every(([, url]) => url.includes('/api/keychain/koho/twofa')))
})

test('handleTwofaChallenge types the UI-submitted code into the challenge field', async () => {
  const page = fakePage({ challenge: true })
  let typed = null
  page.locator = (sel) => {
    if (sel.includes('one-time-code') || sel.includes('otp')) return fakeLocator({ onFill: (v) => { typed = v } })
    if (sel.includes('submit') || sel.includes('Verify')) return fakeLocator({ count: 1 })
    return fakeLocator({ count: 0, visible: false })
  }
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    if (method === 'POST') return { ok: true, json: async () => ({ ok: true }) }
    if (method === 'DELETE') return { ok: true, json: async () => ({ ok: true, code: null }) }
    return { ok: true, json: async () => ({ ok: true, pending: false, code: '731204' }) }
  }
  assert.equal(await handleTwofaChallenge(page, 'koho', { timeoutMs: 5_000, fetchImpl }), true)
  assert.equal(typed, '731204')
})

test('tryKeychainSignIn reports filled and twofa outcomes without logging secrets', async () => {
  mockKeychain()
  try {
    const page = fakePage({ challenge: true })
    let typed = null
    page.locator = (sel) => {
      if (sel.includes('password')) return fakeLocator({ onFill: (v) => page.filled.push(['password', v]) })
      if (sel.includes('email') || sel.includes('user') || sel.includes('card')) return fakeLocator({ onFill: (v) => page.filled.push(['username', v]) })
      if (sel.includes('one-time-code') || sel.includes('otp')) return fakeLocator({ onFill: (v) => { typed = v } })
      if (sel.includes('submit') || sel.includes('Verify')) return fakeLocator({ count: 1 })
      return fakeLocator({ count: 0, visible: false })
    }
    const fetchImpl = async (url, init = {}) => {
      const method = init.method ?? 'GET'
      if (method === 'POST' || method === 'DELETE') return { ok: true, json: async () => ({ ok: true }) }
      return { ok: true, json: async () => ({ ok: true, pending: false, code: '90210' }) }
    }
    const res = await tryKeychainSignIn(page, 'koho', { timeoutMs: 5_000, fetchImpl })
    assert.deepEqual(res, { filled: true, twofa: true })
    assert.equal(typed, '90210')
  } finally {
    __resetSpawnFn()
  }
})
