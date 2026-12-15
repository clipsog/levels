import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { registerKeychainRoutes } from '../server/keychain.mjs'
import { __setSpawnFn, __resetSpawnFn } from '../scripts/keychain.mjs'

function createMockSpawn(responses) {
  return (cmd, args) => {
    const key = args.join(' ')
    const response = responses.get(key) || { code: 1, stdout: '', stderr: 'not mocked' }
    const child = {
      stdin: { write: () => {}, end: () => {}, on: () => {} },
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
    return child
  }
}

async function makeApp() {
  const app = express()
  app.use(express.json())
  registerKeychainRoutes(app)
  return app
}

async function request(app, method, url, body) {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const port = server.address().port
      try {
        const res = await fetch(`http://127.0.0.1:${port}${url}`, {
          method,
          headers: { 'x-levels': '1', 'content-type': 'application/json', origin: 'http://127.0.0.1' },
          body: body ? JSON.stringify(body) : undefined,
        })
        const data = await res.json().catch(() => ({}))
        resolve({ status: res.status, data })
      } catch (e) {
        resolve({ status: 0, data: { error: String(e) } })
      } finally {
        server.close()
      }
    })
  })
}

test('GET /api/keychain/:bankId returns exists=false when no credentials', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 44, stdout: '', stderr: 'not found' }],
  ]))
  __setSpawnFn(mockSpawn)
  const app = await makeApp()
  const res = await request(app, 'GET', '/api/keychain/koho')
  assert.equal(res.status, 200)
  assert.equal(res.data.exists, false)
  assert.equal(res.data.username, null)
  __resetSpawnFn()
})

test('GET /api/keychain/:bankId returns exists=true and username when credentials exist', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 0, stdout: 'secret123\n', stderr: '' }],
    ['find-generic-password -s levels-bank-koho', { code: 0, stdout: '    "acct"<blob>="user@example.com"\n    "svce"<blob>="levels-bank-koho"\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  const app = await makeApp()
  const res = await request(app, 'GET', '/api/keychain/koho')
  assert.equal(res.status, 200)
  assert.equal(res.data.exists, true)
  assert.equal(res.data.username, 'user@example.com')
  __resetSpawnFn()
})

test('POST /api/keychain/:bankId saves credentials', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['-i add-generic-password -s levels-bank-koho -a user@example.com -U -w', { code: 0, stdout: '', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  const app = await makeApp()
  const res = await request(app, 'POST', '/api/keychain/koho', { username: 'user@example.com', password: 'newpass' })
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
  __resetSpawnFn()
})

test('POST /api/keychain/:bankId rejects missing username/password', async () => {
  const app = await makeApp()
  const res = await request(app, 'POST', '/api/keychain/koho', { username: 'user@example.com' })
  assert.equal(res.status, 400)
  assert.match(res.data.error, /required/)
})

test('DELETE /api/keychain/:bankId removes credentials', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['delete-generic-password -s levels-bank-koho', { code: 0, stdout: '', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  const app = await makeApp()
  const res = await request(app, 'DELETE', '/api/keychain/koho')
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
  __resetSpawnFn()
})

test('POST /api/keychain/:bankId/twofa creates pending request', async () => {
  const app = await makeApp()
  const res = await request(app, 'POST', '/api/keychain/koho/twofa')
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
})

test('GET /api/keychain/:bankId/twofa returns pending=true when request exists', async () => {
  const app = await makeApp()
  await request(app, 'POST', '/api/keychain/koho/twofa')
  const res = await request(app, 'GET', '/api/keychain/koho/twofa')
  assert.equal(res.status, 200)
  assert.equal(res.data.pending, true)
})

test('PUT /api/keychain/:bankId/twofa submits code', async () => {
  const app = await makeApp()
  await request(app, 'POST', '/api/keychain/koho/twofa')
  const res = await request(app, 'PUT', '/api/keychain/koho/twofa', { code: '123456' })
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
})

test('DELETE /api/keychain/:bankId/twofa returns and consumes code', async () => {
  const app = await makeApp()
  await request(app, 'POST', '/api/keychain/koho/twofa')
  await request(app, 'PUT', '/api/keychain/koho/twofa', { code: '123456' })
  const res = await request(app, 'DELETE', '/api/keychain/koho/twofa')
  assert.equal(res.status, 200)
  assert.equal(res.data.code, '123456')
  // Second delete returns null
  const res2 = await request(app, 'DELETE', '/api/keychain/koho/twofa')
  assert.equal(res2.data.code, null)
})

test('PUT /api/keychain/:bankId/twofa rejects invalid code', async () => {
  const app = await makeApp()
  await request(app, 'POST', '/api/keychain/koho/twofa')
  const res = await request(app, 'PUT', '/api/keychain/koho/twofa', { code: 'abc' })
  assert.equal(res.status, 400)
})