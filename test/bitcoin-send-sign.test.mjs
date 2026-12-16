import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { Address, Psbt, SignOptions, Wallet, seed_to_descriptor } from '@bitcoindevkit/bdk-wallet-node'
import { setupWatchWallet, syncWatchWallet } from '../server/bitcoin.mjs'
import { broadcastSignedPsbt, buildSendPsbt, verifySignedPsbt } from '../server/bitcoin-send.mjs'
import { registerBitcoinRoutes } from '../server/bitcoin-routes.mjs'
import { startMockEsplora } from './esplora-mock.mjs'

/* TEST ONLY: deterministic throwaway key material used only inside tests. Never exported to production code. */
const TEST_ONLY_SEED = (fill) => new Uint8Array(32).fill(fill)

async function signedFixture(network, values = [100_000], fill = 31) {
  const pair = seed_to_descriptor(TEST_ONLY_SEED(fill), network, 'p2wpkh')
  const priv = Wallet.create(network, pair.external, pair.internal)
  const descriptor = priv.public_descriptor('external')
  const changeDescriptor = priv.public_descriptor('internal')
  const mock = await startMockEsplora({ network })
  try {
    const setup = setupWatchWallet({ descriptor, changeDescriptor, network })
    let changesetJson = setup.changesetJson
    let nextAddress = setup.nextReceive.address
    let synced = null
    for (const valueSats of values) {
      const spk = Address.from_string(nextAddress, network).script_pubkey.to_hex_string()
      mock.addTx({ scriptPubKeyHex: spk, valueSats })
      synced = await syncWatchWallet({
        descriptor: setup.externalDescriptor,
        changeDescriptor: setup.internalDescriptor,
        network,
        changesetJson,
        backendUrl: mock.url,
        stopGap: 2,
        parallelRequests: 1,
      })
      changesetJson = synced.changesetJson
      nextAddress = synced.nextReceive.address
    }
    return { mock, priv, synced }
  } catch (err) {
    await mock.close()
    priv.free?.()
    throw err
  }
}

async function closeFixture(fixture) {
  await fixture.mock.close()
  fixture.priv.free?.()
}

function testOnlyRecipient(network, fill = 51) {
  const pair = seed_to_descriptor(TEST_ONLY_SEED(fill), network, 'p2wpkh')
  let wallet = null
  try {
    wallet = Wallet.create(network, pair.external, pair.internal)
    return wallet.next_unused_address('external').address.toString()
  } finally {
    wallet?.free?.()
  }
}

function makeDraft(fixture, network, amountSats = 40_000) {
  return buildSendPsbt({
    descriptor: fixture.synced.externalDescriptor,
    changeDescriptor: fixture.synced.internalDescriptor,
    network,
    changesetJson: fixture.synced.changesetJson,
    recipients: [{ address: testOnlyRecipient(network), amountSats }],
    feeRateSatVb: 5,
    allowMainnetSend: network === 'bitcoin',
  })
}

function signDraft(fixture, draft, { finalize = true } = {}) {
  const psbt = Psbt.from_string(draft.psbtBase64)
  try {
    const options = new SignOptions()
    options.try_finalize = finalize
    const signed = fixture.priv.sign(psbt, options)
    return { signed, signedPsbtBase64: psbt.toString() }
  } finally {
    psbt.free?.()
  }
}

function verifyArgs(fixture, network, draft, signedPsbtBase64, allowMainnetSend = false) {
  return {
    network,
    descriptor: fixture.synced.externalDescriptor,
    changeDescriptor: fixture.synced.internalDescriptor,
    unsignedPsbtBase64: draft.psbtBase64,
    signedPsbtBase64,
    allowMainnetSend,
  }
}

for (const [index, network] of ['signet', 'testnet'].entries()) {
  test(`BDK verifies a fully signed ${network} PSBT against the reviewed unsigned transaction`, async () => {
    const fixture = await signedFixture(network, [100_000], 31 + index)
    try {
      const draft = makeDraft(fixture, network)
      const signed = signDraft(fixture, draft)
      assert.equal(signed.signed, true)
      const verified = verifySignedPsbt(verifyArgs(fixture, network, draft, signed.signedPsbtBase64))
      assert.equal(verified.network === network, true)
      assert.equal(verified.txid === draft.txid, true)
      assert.equal(verified.feeSats === draft.feeSats, true)

      const unfinalized = signDraft(fixture, draft, { finalize: false })
      const verifiedUnfinalized = verifySignedPsbt(
        verifyArgs(fixture, network, draft, unfinalized.signedPsbtBase64),
      )
      assert.equal(verifiedUnfinalized.txid === draft.txid, true)
    } finally {
      await closeFixture(fixture)
    }
  })
}

test('verification rejects unsigned, malformed and mismatched signed PSBTs', async () => {
  const fixture = await signedFixture('signet', [100_000], 35)
  try {
    const first = makeDraft(fixture, 'signet', 40_000)
    const second = makeDraft(fixture, 'signet', 30_000)
    assert.ok(first.txid !== second.txid)

    assert.throws(
      () => verifySignedPsbt(verifyArgs(fixture, 'signet', first, first.psbtBase64)),
      /not fully signed/,
    )
    assert.throws(
      () => verifySignedPsbt(verifyArgs(fixture, 'signet', first, 'not-a-psbt')),
      /Could not read the signed PSBT/,
    )
    const signedSecond = signDraft(fixture, second)
    assert.throws(
      () => verifySignedPsbt(verifyArgs(fixture, 'signet', first, signedSecond.signedPsbtBase64)),
      /does not match the reviewed transaction/,
    )
    const signedFirst = signDraft(fixture, first)
    let mismatch = ''
    try {
      verifySignedPsbt(verifyArgs(fixture, 'signet', second, signedFirst.signedPsbtBase64))
    } catch (err) {
      mismatch = String(err.message)
    }
    assert.match(mismatch, /does not match the reviewed transaction/)
    assert.equal(mismatch.includes(first.txid), false)
    assert.equal(mismatch.includes(second.txid), false)
  } finally {
    await closeFixture(fixture)
  }
})

test('mainnet verification and broadcast remain gated behind allowMainnetSend', async () => {
  const fixture = await signedFixture('bitcoin', [100_000], 37)
  try {
    const draft = makeDraft(fixture, 'bitcoin')
    const signed = signDraft(fixture, draft)
    assert.throws(
      () => verifySignedPsbt(verifyArgs(fixture, 'bitcoin', draft, signed.signedPsbtBase64, false)),
      /Mainnet sending is disabled/,
    )
    const verified = verifySignedPsbt(verifyArgs(fixture, 'bitcoin', draft, signed.signedPsbtBase64, true))
    assert.equal(verified.txid === draft.txid, true)
    assert.equal(verified.network === 'bitcoin', true)

    const postCount = () => fixture.mock.requests.filter((r) => r === 'POST /tx').length
    await assert.rejects(
      () =>
        broadcastSignedPsbt({
          ...verifyArgs(fixture, 'bitcoin', draft, signed.signedPsbtBase64, false),
          backendUrl: fixture.mock.url,
          confirm: true,
        }),
      /Mainnet sending is disabled/,
    )
    assert.equal(postCount(), 0)
    assert.equal(fixture.mock.broadcasts.length, 0)

    const sent = await broadcastSignedPsbt({
      ...verifyArgs(fixture, 'bitcoin', draft, signed.signedPsbtBase64, true),
      backendUrl: fixture.mock.url,
      confirm: true,
    })
    assert.equal(sent.txid === draft.txid, true)
    assert.equal(fixture.mock.broadcasts.length, 1)
    assert.equal(fixture.mock.broadcasts[0].txid === draft.txid, true)
  } finally {
    await closeFixture(fixture)
  }
})

test('broadcast requires explicit confirmation, configured backend and reports safe backend errors', async () => {
  const fixture = await signedFixture('signet', [100_000], 39)
  try {
    const draft = makeDraft(fixture, 'signet')
    const signed = signDraft(fixture, draft)
    const base = {
      ...verifyArgs(fixture, 'signet', draft, signed.signedPsbtBase64),
      backendUrl: fixture.mock.url,
    }
    const postCount = () => fixture.mock.requests.filter((r) => r === 'POST /tx').length
    const beforeRequests = fixture.mock.requests.length

    await assert.rejects(() => broadcastSignedPsbt({ ...base, confirm: false }), /Confirm broadcast/)
    await assert.rejects(() => broadcastSignedPsbt({ ...base, confirm: undefined }), /Confirm broadcast/)
    assert.equal(fixture.mock.requests.length, beforeRequests)
    assert.equal(fixture.mock.broadcasts.length, 0)

    await assert.rejects(
      () => broadcastSignedPsbt({ ...base, backendUrl: undefined, confirm: true }),
      /No Bitcoin backend is configured/,
    )
    assert.equal(fixture.mock.requests.length, beforeRequests)

    const sent = await broadcastSignedPsbt({ ...base, confirm: true })
    assert.equal(sent.txid === draft.txid, true)
    assert.equal(sent.feeSats === draft.feeSats, true)
    assert.equal(fixture.mock.broadcasts.length, 1)
    assert.equal(fixture.mock.broadcasts[0].txid === draft.txid, true)
    assert.ok(fixture.mock.broadcasts[0].rawHex.length > 0)
    assert.equal(postCount(), 1)

    fixture.mock.setFailAll(true)
    let failure = ''
    try {
      await broadcastSignedPsbt({ ...base, confirm: true })
    } catch (err) {
      failure = String(err.message)
    }
    assert.match(failure, /Could not broadcast the transaction through the Bitcoin backend/)
    assert.equal(failure.includes(fixture.mock.url), false)
    assert.equal(fixture.mock.broadcasts.length, 1)
  } finally {
    await closeFixture(fixture)
  }
})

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
  const request = async (method, url, body, opts = {}) => {
    const headers = { 'content-type': 'application/json' }
    if (opts.levels !== false) headers['x-levels'] = '1'
    if (opts.origin !== null) headers.origin = opts.origin ?? 'http://127.0.0.1'
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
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
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-sign-'))
  const prev = process.env.LEVELS_ESPLORA_CONFIG
  process.env.LEVELS_ESPLORA_CONFIG = path.join(dir, '.esplora.json')
  try {
    await fn()
  } finally {
    if (prev === undefined) delete process.env.LEVELS_ESPLORA_CONFIG
    else process.env.LEVELS_ESPLORA_CONFIG = prev
    rmSync(dir, { recursive: true, force: true })
  }
}

function routeVerifyBody(fixture, network, draft, signedPsbtBase64) {
  return {
    network,
    descriptor: fixture.synced.externalDescriptor,
    changeDescriptor: fixture.synced.internalDescriptor,
    unsignedPsbtBase64: draft.psbtBase64,
    signedPsbtBase64,
  }
}

test('verify and broadcast routes are guarded and require strict confirmation before network use', async () => {
  const fixture = await signedFixture('signet', [100_000], 41)
  try {
    const draft = makeDraft(fixture, 'signet')
    const signed = signDraft(fixture, draft)
    const body = routeVerifyBody(fixture, 'signet', draft, signed.signedPsbtBase64)
    const postCount = () => fixture.mock.requests.filter((r) => r === 'POST /tx').length

    await withTempConfig(async () => {
      await withServer(makeApp(), async (request) => {
        for (const [method, url] of [
          ['POST', '/api/bitcoin/send/verify'],
          ['POST', '/api/bitcoin/send/broadcast'],
        ]) {
          assert.equal((await request(method, url, body, { levels: false })).status, 403)
          assert.equal((await request(method, url, body, { origin: 'https://evil.example' })).status, 403)
        }

        const noBackend = await request('POST', '/api/bitcoin/send/broadcast', { ...body, confirm: true })
        assert.equal(noBackend.status, 200)
        assert.equal(noBackend.data.ok, false)
        assert.equal(noBackend.data.code, 'not-configured')
        assert.equal(postCount(), 0)

        const verified = await request('POST', '/api/bitcoin/send/verify', body)
        assert.equal(verified.status, 200)
        assert.equal(verified.data.ok, true)
        assert.equal(verified.data.txid === draft.txid, true)
        assert.equal(verified.data.feeSats === draft.feeSats, true)

        const malformed = await request('POST', '/api/bitcoin/send/verify', { ...body, signedPsbtBase64: 'bad' })
        assert.equal(malformed.status, 400)
        assert.equal(malformed.text.includes('bad'), false)

        await request('PUT', '/api/bitcoin/settings', { url: fixture.mock.url })
        const unconfirmed = await request('POST', '/api/bitcoin/send/broadcast', { ...body, confirm: false })
        assert.equal(unconfirmed.status, 400)
        assert.match(unconfirmed.data.error, /Confirm broadcast/)
        const stringConfirm = await request('POST', '/api/bitcoin/send/broadcast', { ...body, confirm: 'true' })
        assert.equal(stringConfirm.status, 400)
        assert.equal(postCount(), 0)
        assert.equal(fixture.mock.broadcasts.length, 0)

        const broadcast = await request('POST', '/api/bitcoin/send/broadcast', { ...body, confirm: true })
        assert.equal(broadcast.status, 200)
        assert.equal(broadcast.data.ok, true)
        assert.equal(broadcast.data.txid === draft.txid, true)
        assert.equal(fixture.mock.broadcasts.length, 1)
        assert.equal(fixture.mock.broadcasts[0].txid === draft.txid, true)
        assert.equal(postCount(), 1)

        fixture.mock.setFailAll(true)
        const failed = await request('POST', '/api/bitcoin/send/broadcast', { ...body, confirm: true })
        assert.equal(failed.status, 502)
        assert.match(failed.data.error, /Could not broadcast the transaction through the Bitcoin backend/)
        assert.equal(failed.text.includes(fixture.mock.url), false)
        assert.equal(fixture.mock.broadcasts.length, 1)
      })
    })
  } finally {
    await closeFixture(fixture)
  }
})

test('mainnet verify and broadcast routes are denied until the server setting is enabled', async () => {
  const fixture = await signedFixture('bitcoin', [100_000], 43)
  try {
    const draft = makeDraft(fixture, 'bitcoin')
    const signed = signDraft(fixture, draft)
    const body = routeVerifyBody(fixture, 'bitcoin', draft, signed.signedPsbtBase64)
    const postCount = () => fixture.mock.requests.filter((r) => r === 'POST /tx').length

    await withTempConfig(async () => {
      await withServer(makeApp(), async (request) => {
        const verifyDenied = await request('POST', '/api/bitcoin/send/verify', body)
        assert.equal(verifyDenied.status, 403)
        assert.match(verifyDenied.data.error, /Mainnet sending is disabled/)

        await request('PUT', '/api/bitcoin/settings', { url: fixture.mock.url })
        const broadcastDenied = await request('POST', '/api/bitcoin/send/broadcast', {
          ...body,
          confirm: true,
        })
        assert.equal(broadcastDenied.status, 403)
        assert.match(broadcastDenied.data.error, /Mainnet sending is disabled/)
        assert.equal(postCount(), 0)
        assert.equal(fixture.mock.broadcasts.length, 0)

        await request('PUT', '/api/bitcoin/settings', { url: fixture.mock.url, allowMainnetSend: true })
        const verifyAllowed = await request('POST', '/api/bitcoin/send/verify', body)
        assert.equal(verifyAllowed.status, 200)
        assert.equal(verifyAllowed.data.txid === draft.txid, true)

        const broadcastAllowed = await request('POST', '/api/bitcoin/send/broadcast', {
          ...body,
          confirm: true,
        })
        assert.equal(broadcastAllowed.status, 200)
        assert.equal(broadcastAllowed.data.txid === draft.txid, true)
        assert.equal(fixture.mock.broadcasts.length, 1)
        assert.equal(postCount(), 1)
      })
    })
  } finally {
    await closeFixture(fixture)
  }
})
