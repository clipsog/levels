import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveLogoUrl, PLACEHOLDER_LOGO } from '../src/components/holdings/logo.ts'

const origFetch = globalThis.fetch

function installFetch(responder) {
  globalThis.fetch = async (input, init) => responder(String(input), init ?? {})
}

/** Mock fetch that returns a promise which never resolves on its own, but
 * rejects when the AbortController signal aborts — simulating a request that
 * would hang forever without the 5s timeout in resolveLogoUrl. */
function installHangUntilAbort() {
  globalThis.fetch = async (_input, init) => {
    const { signal } = init ?? {}
    return new Promise((_resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      const onAbort = () => {
        signal?.removeEventListener('abort', onAbort)
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }
}

test('holdings logo: resolveLogoUrl returns the Clearbit URL when the service responds OK', async () => {
  installFetch(async () => new Response(null, { status: 200 }))
  try {
    const src = await resolveLogoUrl('AAPL')
    assert.equal(src, 'https://logo.clearbit.com/aapl.com')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('holdings logo: resolveLogoUrl falls back to placeholder when the service returns non-OK', async () => {
  installFetch(async () => new Response(null, { status: 404 }))
  try {
    const src = await resolveLogoUrl('MSFT')
    assert.equal(src, PLACEHOLDER_LOGO)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('holdings logo: resolveLogoUrl falls back to placeholder when the request throws', async () => {
  installFetch(async () => {
    throw new TypeError('network down')
  })
  try {
    const src = await resolveLogoUrl('GOOG')
    assert.equal(src, PLACEHOLDER_LOGO)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('holdings logo: resolveLogoUrl falls back to placeholder when the request times out', async () => {
  installHangUntilAbort()
  try {
    const start = Date.now()
    const src = await resolveLogoUrl('TSLA')
    const elapsed = Date.now() - start
    assert.equal(src, PLACEHOLDER_LOGO)
    assert.ok(elapsed < 6000, `expected abort within ~5s, took ${elapsed}ms`)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('holdings logo: resolveLogoUrl caches results per symbol', async () => {
  let calls = 0
  installFetch(async () => {
    calls += 1
    return new Response(null, { status: 200 })
  })
  try {
    const a = await resolveLogoUrl('NVDA')
    const b = await resolveLogoUrl('NVDA')
    assert.equal(a, b)
    assert.equal(calls, 1, 'expected only one network call for a cached symbol')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('holdings logo: placeholder constant is the bundled SVG', () => {
  assert.equal(PLACEHOLDER_LOGO, '/assets/placeholder-logo.svg')
})
