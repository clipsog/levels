import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { Address, Psbt, Wallet, seed_to_descriptor } from '@bitcoindevkit/bdk-wallet-node'
import { setupWatchWallet, syncWatchWallet } from '../server/bitcoin.mjs'
import { buildSendPsbt, fetchFeeEstimates } from '../server/bitcoin-send.mjs'
import { registerBitcoinRoutes } from '../server/bitcoin-routes.mjs'
import { startMockEsplora } from './esplora-mock.mjs'

/* TEST ONLY: deterministic throwaway key material used only inside tests. Never exported to production code. */
const TEST_ONLY_SEED = (fill) => new Uint8Array(32).fill(fill)

function testOnlyPublicWallet(network, fill = 7) {
  const pair = seed_to_descriptor(TEST_ONLY_SEED(fill), network, 'p2wpkh')
  let wallet
  try {
    wallet = Wallet.create(network, pair.external, pair.internal)
    const descriptor = wallet.public_descriptor('external')
    const changeDescriptor = wallet.public_descriptor('internal')
    const address = wallet.next_unused_address('external').address.toString()
    return { descriptor, changeDescriptor, address }
  } finally {
    wallet?.free?.()
  }
}

async function fundedTestWallet(network, values = [100_000], fill = 7) {
  const material = testOnlyPublicWallet(network, fill)
  const mock = await startMockEsplora({ network })
  try {
      const setup = setupWatchWallet({
      descriptor: material.descriptor,
      changeDescriptor: material.changeDescriptor,
      network,
    })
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
    return { mock, setup, synced, material }
  } catch (err) {
    await mock.close()
    throw err
  }
}

function buildInputs(wallet, network, overrides = {}) {
  return {
    descriptor: wallet.externalDescriptor,
    changeDescriptor: wallet.internalDescriptor,
    network,
    changesetJson: wallet.changesetJson,
    feeRateSatVb: 5,
    ...overrides,
  }
}

test('fee estimates come from the configured Esplora through BDK and require a backend', async () => {
  const mock = await startMockEsplora()
  try {
    mock.setFeeEstimates({ 1: 12.2, 3: 4.9, 6: 3.1, 144: 0.4 })
    const rates = await fetchFeeEstimates({ backendUrl: mock.url })
    assert.deepEqual(rates, [
      { blocks: 1, satPerVb: 13 },
      { blocks: 3, satPerVb: 5 },
      { blocks: 6, satPerVb: 4 },
      { blocks: 144, satPerVb: 1 },
    ])
    await assert.rejects(() => fetchFeeEstimates({}), /No Bitcoin backend is configured/)
    mock.setFailAll(true)
    await assert.rejects(() => fetchFeeEstimates({ backendUrl: mock.url }), /Could not fetch fee estimates/)
    assert.equal(JSON.stringify(await fetchFeeEstimates({ backendUrl: mock.url }).catch((e) => e.message)).includes(mock.url), false)
  } finally {
    await mock.close()
  }
})

for (const network of ['signet', 'testnet']) {
  test(`BDK builds an unsigned PSBT for ${network} with recipient, fee, change and fresh change addresses`, async () => {
    const { mock, synced } = await fundedTestWallet(network, [100_000])
    try {
      const recipient = testOnlyPublicWallet(network, 11).address
      const draft = buildSendPsbt(
        buildInputs(synced, network, {
          recipients: [{ address: recipient, amountSats: 40_000 }],
        }),
      )
      assert.equal(draft.network, network)
      assert.equal(draft.feeRateSatVb, 5)
      assert.equal(draft.inputs.length, 1)
      assert.equal(draft.inputs[0].valueSats, 100_000)
      assert.equal(draft.outputs.filter((o) => o.role === 'recipient').length, 1)
      const sent = draft.outputs.find((o) => o.role === 'recipient')
      assert.equal(sent.address, recipient)
      assert.equal(sent.amountSats, 40_000)
      assert.ok(draft.change)
      assert.ok(draft.change.amountSats > 0)
      assert.notEqual(draft.change.address, recipient)
      assert.equal(draft.feeSats, 100_000 - 40_000 - draft.change.amountSats)
      assert.ok(draft.feeSats > 0)
      assert.ok(draft.changesetJson)

      const psbt = Psbt.from_string(draft.psbtBase64)
      try {
        assert.equal(psbt.unsigned_tx.compute_txid().toString(), draft.txid)
        assert.equal(psbt.unsigned_tx.output.length, draft.outputs.length)
      } finally {
        psbt.free?.()
      }

      const second = buildSendPsbt(
        buildInputs(synced, network, {
          changesetJson: draft.changesetJson,
          recipients: [{ address: recipient, amountSats: 40_000 }],
        }),
      )
      assert.ok(second.change)
      assert.ok(draft.change)
      assert.notEqual(second.change.address, draft.change.address)
    } finally {
      await mock.close()
    }
  })
}

test('manual coin control spends only selected wallet UTXOs and rejects unknown outpoints', async () => {
  const { mock, synced } = await fundedTestWallet('signet', [100_000, 60_000])
  try {
    assert.equal(synced.utxos.length, 2)
    const smallest = [...synced.utxos].sort((a, b) => a.valueSats - b.valueSats)[0]
    const recipient = testOnlyPublicWallet('signet', 13).address
    const draft = buildSendPsbt(
      buildInputs(synced, 'signet', {
        recipients: [{ address: recipient, amountSats: 20_000 }],
        selectedOutpoints: [smallest.outpoint],
      }),
    )
    assert.equal(draft.inputs.length, 1)
    assert.equal(draft.inputs[0].outpoint, smallest.outpoint)
    assert.equal(draft.inputs[0].valueSats, 60_000)

    assert.throws(
      () =>
        buildSendPsbt(
          buildInputs(synced, 'signet', {
            recipients: [{ address: recipient, amountSats: 20_000 }],
            selectedOutpoints: ['00'.repeat(32) + ':0'],
          }),
        ),
      /selected coins is not available/,
    )
    assert.throws(
      () =>
        buildSendPsbt(
          buildInputs(synced, 'signet', {
            recipients: [{ address: recipient, amountSats: 1 }],
            selectedOutpoints: [smallest.outpoint],
          }),
        ),
      /Not enough spendable coins|below the dust limit|Could not build/,
    )
  } finally {
    await mock.close()
  }
})

test('wrong-network and invalid recipient addresses are rejected without echoing input', async () => {
  const { mock, synced } = await fundedTestWallet('signet', [100_000])
  try {
    const mainnetAddress = testOnlyPublicWallet('bitcoin', 11).address
    let message = ''
    try {
      buildSendPsbt(
        buildInputs(synced, 'signet', {
          recipients: [{ address: mainnetAddress, amountSats: 10_000 }],
        }),
      )
    } catch (err) {
      message = String(err.message)
    }
    assert.match(message, /valid recipient address/)
    assert.equal(message.includes(mainnetAddress), false)

    const signetAddress = testOnlyPublicWallet('signet', 13).address
    assert.throws(
      () =>
        buildSendPsbt(
          buildInputs(synced, 'signet', {
            recipients: [{ address: 'not-an-address', amountSats: 10_000 }],
          }),
        ),
      /valid recipient address/,
    )
    assert.throws(
      () =>
        buildSendPsbt(
          buildInputs(synced, 'signet', {
            recipients: [{ address: signetAddress, amountSats: 0 }],
          }),
        ),
      /amount in sats greater than zero/,
    )
    assert.throws(
      () =>
        buildSendPsbt(
          buildInputs(synced, 'signet', {
            recipients: [{ address: signetAddress, amountSats: 10_000 }],
            feeRateSatVb: 0,
          }),
        ),
      /fee rate/,
    )
  } finally {
    await mock.close()
  }
})

test('mainnet sending is refused unless allowMainnetSend is explicitly true', async () => {
  const { mock, synced } = await fundedTestWallet('bitcoin', [100_000])
  try {
    const recipient = testOnlyPublicWallet('bitcoin', 13).address
    const inputs = buildInputs(synced, 'bitcoin', {
      recipients: [{ address: recipient, amountSats: 20_000 }],
    })
    assert.throws(() => buildSendPsbt(inputs), /Mainnet sending is disabled/)
    const draft = buildSendPsbt({ ...inputs, allowMainnetSend: true })
    assert.equal(draft.network, 'bitcoin')
    assert.ok(draft.change)
  } finally {
    await mock.close()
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
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-send-'))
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

test('guarded send routes require local Levels origin and header', async () => {
  await withTempConfig(async () => {
    await withServer(makeApp(), async (request) => {
      for (const [method, url, body] of [
        ['GET', '/api/bitcoin/fee-estimates', undefined],
        ['POST', '/api/bitcoin/send/build', {}],
      ]) {
        assert.equal((await request(method, url, body, { levels: false })).status, 403)
        assert.equal((await request(method, url, body, { origin: 'https://evil.example' })).status, 403)
      }
    })
  })
})

test('fee route requires configured backend; build route enforces mainnet gate and validates input', async () => {
  const mock = await startMockEsplora()
  try {
    const signet = await fundedTestWallet('signet', [100_000], 21)
    const mainnet = await fundedTestWallet('bitcoin', [100_000], 22)
    try {
      await withTempConfig(async () => {
        await withServer(makeApp(), async (request) => {
          const noBackend = await request('GET', '/api/bitcoin/fee-estimates')
          assert.equal(noBackend.status, 200)
          assert.equal(noBackend.data.ok, false)
          assert.equal(noBackend.data.code, 'not-configured')
          assert.equal(mock.requests.length, 0)

          await request('PUT', '/api/bitcoin/settings', { url: mock.url })
          const fees = await request('GET', '/api/bitcoin/fee-estimates')
          assert.equal(fees.status, 200)
          assert.equal(fees.data.ok, true)
          assert.ok(fees.data.rates.length > 0)
          assert.ok(mock.requests.some((r) => r.startsWith('GET /fee-estimates')))

          const recipient = testOnlyPublicWallet('signet', 23).address
          const built = await request('POST', '/api/bitcoin/send/build', {
            ...buildInputs(signet.synced, 'signet', {
              recipients: [{ address: recipient, amountSats: 20_000 }],
            }),
          })
          assert.equal(built.status, 200)
          assert.equal(built.data.ok, true)
          assert.equal(built.data.draft.network, 'signet')
          assert.ok(built.data.draft.psbtBase64)

          const bad = await request(
            'POST',
            '/api/bitcoin/send/build',
            buildInputs(signet.synced, 'signet', {
              recipients: [{ address: 'bad-address', amountSats: 20_000 }],
            }),
          )
          assert.equal(bad.status, 400)
          assert.equal(bad.text.includes('bad-address'), false)

          const mainnetRecipient = testOnlyPublicWallet('bitcoin', 24).address
          const denied = await request(
            'POST',
            '/api/bitcoin/send/build',
            buildInputs(mainnet.synced, 'bitcoin', {
              recipients: [{ address: mainnetRecipient, amountSats: 20_000 }],
            }),
          )
          assert.equal(denied.status, 403)
          assert.match(denied.data.error, /Mainnet sending is disabled/)
          assert.equal(denied.text.includes(mainnetRecipient), false)

          await request('PUT', '/api/bitcoin/settings', { url: mock.url, allowMainnetSend: true })
          const allowed = await request(
            'POST',
            '/api/bitcoin/send/build',
            buildInputs(mainnet.synced, 'bitcoin', {
              recipients: [{ address: mainnetRecipient, amountSats: 20_000 }],
            }),
          )
          assert.equal(allowed.status, 200)
          assert.equal(allowed.data.draft.network, 'bitcoin')
        })
      })
    } finally {
      await signet.mock.close()
      await mainnet.mock.close()
    }
  } finally {
    await mock.close()
  }
})
