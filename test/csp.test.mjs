import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { cspHeader } from '../server/csp.mjs'
import express from 'express'
import { cspMiddleware } from '../server/csp.mjs'

test('cspHeader allows cdn.plaid.com for script and frame', () => {
  const csp = cspHeader()
  assert.match(csp, /script-src 'self' https:\/\/cdn\.plaid\.com/)
  assert.match(csp, /frame-src https:\/\/cdn\.plaid\.com/)
  assert.match(csp, /child-src https:\/\/cdn\.plaid\.com/)
  assert.match(csp, /object-src 'none'/)
  assert.match(csp, /frame-ancestors 'none'/)
  // No wildcard origins
  assert.ok(!csp.includes('*'))
})

test('cspHeader connects to the configured Plaid API host', () => {
  const orig = process.env.PLAID_ENV
  process.env.PLAID_ENV = 'sandbox'
  try {
    assert.match(cspHeader(), /connect-src 'self' https:\/\/sandbox\.plaid\.com/)
  } finally {
    process.env.PLAID_ENV = orig
  }
})

test('cspHeader connects to production host when PLAID_ENV=production', () => {
  const orig = process.env.PLAID_ENV
  process.env.PLAID_ENV = 'production'
  try {
    assert.match(cspHeader(), /connect-src 'self' https:\/\/production\.plaid\.com/)
  } finally {
    process.env.PLAID_ENV = orig
  }
})

test('cspMiddleware sets CSP on HTML responses', async () => {
  const app = express()
  app.use(cspMiddleware)
  app.get('/', (_req, res) => res.send('<!DOCTYPE html><html><body>hi</body></html>'))
  app.get('/api/x', (_req, res) => res.json({ ok: true }))

  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = typeof addr === 'object' ? addr.port : 0

  try {
    const htmlRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/`, (res) => resolve(res)).on('error', reject)
    })
    const csp = htmlRes.headers['content-security-policy']
    assert.ok(csp, 'CSP header should be set on HTML')
    assert.match(csp, /script-src 'self' https:\/\/cdn\.plaid\.com/)

    const apiRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/x`, (res) => resolve(res)).on('error', reject)
    })
    assert.equal(apiRes.headers['content-security-policy'], undefined, 'CSP should not be set on JSON API responses')
  } finally {
    server.close()
  }
})
