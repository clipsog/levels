import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { registerBitcoinRoutes } from '../server/bitcoin-routes.mjs'
import { networkCalls } from '../server/network.mjs'
import { startMockEsplora } from './esplora-mock.mjs'
import { Address } from '@bitcoindevkit/bdk-wallet-node'

const BIP86_XPUB =
  'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
const BIP86_DESC = `tr(${BIP86_XPUB}/0/*)`
const BIP86_RECV_0 = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
const PRIVATE_XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'

function makeApp() {
  const app = express()
  app.use(express.json())
  registerBitcoinRoutes(app)
  return app
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  async function request(method, url, body, opts = {}) {
    const headers = { 'content-type': 'application/json' }
    if (opts.levels !== false) headers['x-levels'] = '1'
    if (opts.origin !== null) headers.origin = opts.origin ?? 'http://127.0.0.1'
    const res = await fetch(`${base}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = {}
    }
    return { status: res.status, data, text }
  }
  try {
    await fn(request)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

async function withTempConfig(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-esplora-'))
  const prev = process.env.LEVELS_ESPLORA_CONFIG
  const file = path.join(dir, '.esplora.json')
  process.env.LEVELS_ESPLORA_CONFIG = file
  try {
    await fn(file)
  } finally {
    if (prev === undefined) delete process.env.LEVELS_ESPLORA_CONFIG
    else process.env.LEVELS_ESPLORA_CONFIG = prev
    rmSync(dir, { recursive: true, force: true })
  }
}

test('bitcoin routes reject requests that are not from Levels on localhost', async () => {
  await withTempConfig(async () => {
    await withServer(makeApp(), async (request) => {
      assert.equal((await request('GET', '/api/bitcoin/settings', undefined, { levels: false })).status, 403)
      assert.equal((await request('GET', '/api/bitcoin/settings', undefined, { origin: 'https://evil.example' })).status, 403)
      assert.equal((await request('PUT', '/api/bitcoin/settings', { url: 'https://mempool.space/api' }, { levels: false })).status, 403)
      assert.equal((await request('POST', '/api/bitcoin/setup', { descriptor: BIP86_DESC }, { levels: false })).status, 403)
      assert.equal((await request('POST', '/api/bitcoin/sync', {}, { levels: false })).status, 403)
    })
  })
})

test('settings default to unconfigured, validate URLs, persist privately and surface in /api/network only once set', async () => {
  await withTempConfig(async (file) => {
    await withServer(makeApp(), async (request) => {
      const initial = await request('GET', '/api/bitcoin/settings')
      assert.equal(initial.status, 200)
      assert.deepEqual(initial.data, { configured: false, url: null, allowMainnetSend: false, updatedAt: null })
      assert.equal(existsSync(file), false)
      assert.equal(networkCalls().some((c) => c.id === 'bitcoin-esplora'), false)

      const bad = await request('PUT', '/api/bitcoin/settings', { url: 'ftp://example.com/secret' })
      assert.equal(bad.status, 400)
      assert.match(bad.data.error, /valid Esplora/)
      assert.equal(bad.text.includes('example.com'), false)
      assert.equal(existsSync(file), false)

      const good = await request('PUT', '/api/bitcoin/settings', { url: 'https://mempool.space/api/' })
      assert.equal(good.status, 200)
      assert.equal(good.data.configured, true)
      assert.equal(good.data.url, 'https://mempool.space/api')
      assert.equal(good.data.allowMainnetSend, false)
      assert.equal(typeof good.data.updatedAt, 'string')
      assert.equal(existsSync(file), true)
      assert.equal(statSync(file).mode & 0o777, 0o600)
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).url, 'https://mempool.space/api')
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).allowMainnetSend, false)

      const invalidGate = await request('PUT', '/api/bitcoin/settings', { url: 'https://mempool.space/api', allowMainnetSend: 'yes' })
      assert.equal(invalidGate.status, 400)
      assert.match(invalidGate.data.error, /mainnet sending/)

      const enabled = await request('PUT', '/api/bitcoin/settings', { url: 'https://mempool.space/api', allowMainnetSend: true })
      assert.equal(enabled.status, 200)
      assert.equal(enabled.data.allowMainnetSend, true)
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).allowMainnetSend, true)

      const preserved = await request('PUT', '/api/bitcoin/settings', { url: 'http://127.0.0.1:50001/api' })
      assert.equal(preserved.data.allowMainnetSend, true)

      const disabled = await request('PUT', '/api/bitcoin/settings', { url: 'http://127.0.0.1:50001/api', allowMainnetSend: false })
      assert.equal(disabled.data.allowMainnetSend, false)
      const reenabled = await request('PUT', '/api/bitcoin/settings', { url: 'https://mempool.space/api', allowMainnetSend: true })
      assert.equal(reenabled.data.allowMainnetSend, true)

      const listed = networkCalls().find((c) => c.id === 'bitcoin-esplora')
      assert.ok(listed)
      assert.equal(listed.url, 'https://mempool.space/api')
      assert.equal(listed.enabled, true)

      const afterGet = await request('GET', '/api/bitcoin/settings')
      assert.equal(afterGet.data.url, 'https://mempool.space/api')
      assert.equal(afterGet.data.allowMainnetSend, true)

      const cleared = await request('DELETE', '/api/bitcoin/settings')
      assert.equal(cleared.status, 200)
      assert.equal(cleared.data.configured, false)
      assert.equal(cleared.data.allowMainnetSend, false)
      assert.equal(existsSync(file), false)
      assert.equal(networkCalls().some((c) => c.id === 'bitcoin-esplora'), false)
    })
  })
})

test('setup validates descriptors and returns the initial watch-only wallet without any network call', async () => {
  await withTempConfig(async () => {
    await withServer(makeApp(), async (request) => {
      const ok = await request('POST', '/api/bitcoin/setup', { descriptor: BIP86_DESC, network: 'bitcoin' })
      assert.equal(ok.status, 200)
      assert.equal(ok.data.ok, true)
      assert.equal(ok.data.wallet.nextReceive.address, BIP86_RECV_0)
      assert.equal(typeof ok.data.wallet.changesetJson, 'string')
      assert.match(ok.data.wallet.externalDescriptor, /^tr\(/)

      const bad = await request('POST', '/api/bitcoin/setup', {
        descriptor: `wpkh(${PRIVATE_XPRV}/0/*)`,
        network: 'bitcoin',
      })
      assert.equal(bad.status, 400)
      assert.match(bad.data.error, /watch-only|Private keys/)
      assert.equal(bad.text.includes(PRIVATE_XPRV), false)
    })
  })
})

test('sync reports not-configured and never calls a backend until settings are saved', async () => {
  const mock = await startMockEsplora()
  try {
    await withTempConfig(async () => {
      await withServer(makeApp(), async (request) => {
        const setup = await request('POST', '/api/bitcoin/setup', { descriptor: BIP86_DESC, network: 'bitcoin' })
        assert.equal(setup.status, 200)
        const res = await request('POST', '/api/bitcoin/sync', {
          descriptor: setup.data.wallet.externalDescriptor,
          changeDescriptor: setup.data.wallet.internalDescriptor,
          network: 'bitcoin',
          changesetJson: setup.data.wallet.changesetJson,
          stopGap: 2,
          parallelRequests: 1,
        })
        assert.equal(res.status, 200)
        assert.equal(res.data.ok, false)
        assert.equal(res.data.code, 'not-configured')
        assert.match(res.data.error, /No Bitcoin backend is configured/)
        assert.equal(mock.requests.length, 0)
      })
    })
  } finally {
    await mock.close()
  }
})

test('configured sync returns the watch-only snapshot and backend failures are generic', async () => {
  const mock = await startMockEsplora()
  try {
    await withTempConfig(async () => {
      await withServer(makeApp(), async (request) => {
        const setup = await request('POST', '/api/bitcoin/setup', { descriptor: BIP86_DESC, network: 'bitcoin' })
        assert.equal(setup.status, 200)
        const spk = Address.from_string(BIP86_RECV_0, 'bitcoin').script_pubkey.to_hex_string()
        mock.addTx({ scriptPubKeyHex: spk, valueSats: 150_000 })

        const saved = await request('PUT', '/api/bitcoin/settings', { url: mock.url })
        assert.equal(saved.status, 200)
        assert.equal(saved.data.configured, true)

        const synced = await request('POST', '/api/bitcoin/sync', {
          descriptor: setup.data.wallet.externalDescriptor,
          changeDescriptor: setup.data.wallet.internalDescriptor,
          network: 'bitcoin',
          changesetJson: setup.data.wallet.changesetJson,
          stopGap: 2,
          parallelRequests: 1,
        })
        assert.equal(synced.status, 200)
        assert.equal(synced.data.ok, true)
        assert.equal(synced.data.wallet.balance.total, 150_000)
        assert.equal(synced.data.wallet.utxos.length, 1)
        assert.equal(synced.data.wallet.nextReceive.index, 1)
        assert.ok(mock.requests.length > 0)

        const beforeFail = mock.requests.length
        mock.setFailAll(true)
        const failed = await request('POST', '/api/bitcoin/sync', {
          descriptor: setup.data.wallet.externalDescriptor,
          changeDescriptor: setup.data.wallet.internalDescriptor,
          network: 'bitcoin',
          changesetJson: synced.data.wallet.changesetJson,
          stopGap: 2,
          parallelRequests: 1,
        })
        assert.equal(failed.status, 502)
        assert.match(failed.data.error, /Could not sync with the Bitcoin backend/)
        assert.equal(failed.text.includes(mock.url), false)
        assert.equal(failed.text.includes(BIP86_RECV_0), false)
        assert.ok(mock.requests.length > beforeFail)

        const invalid = await request('POST', '/api/bitcoin/sync', {
          descriptor: 'wpkh(nope/0/*)',
          network: 'bitcoin',
        })
        assert.equal(invalid.status, 400)
        assert.match(invalid.data.error, /Could not read that descriptor/)
      })
    })
  } finally {
    await mock.close()
  }
})
