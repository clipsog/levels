import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Address, Wallet, ChangeSet } from '@bitcoindevkit/bdk-wallet-node'
import {
  NETWORKS,
  normalizeEsploraUrl,
  resolveDescriptors,
  setupWatchWallet,
  syncWatchWallet,
} from '../server/bitcoin.mjs'
import { startMockEsplora } from './esplora-mock.mjs'

/* Public BIP84 test vector (m/84'/0'/0') from BIP-0084. */
const BIP84_ZPUB =
  'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs'
const BIP84_RECV_0 = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const BIP84_RECV_1 = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g'
const BIP84_CHANGE_0 = 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el'

/* Public BIP86 test vector (m/86'/0'/0') from BIP-0086. */
const BIP86_XPUB =
  'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ'
const BIP86_RECV_0 = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
const BIP86_RECV_1 = 'bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh'

const BIP86_DESC = `tr(${BIP86_XPUB}/0/*)`

const BIP84_XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'
const BIP84_ZPRV =
  'zprvAdG4iTXWBoARxkkzNpNh8r6Qag3irQB8PzEMkAFeTRXxHpbF9z4QgEvBRmfvqWvGp42t42nvgGpNgYSJA9iefm1yYNZKEm7z6qUWCroSQnE'
const BIP84_WIF = 'KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d'
const SEED_PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const spkOf = (address, network = 'bitcoin') => Address.from_string(address, network).script_pubkey.to_hex_string()

test('nets are explicit and supported', () => {
  assert.deepEqual(NETWORKS, ['bitcoin', 'testnet', 'testnet4', 'signet', 'regtest'])
})

test('normalizeEsploraUrl has no default and only accepts clean http(s) base URLs', () => {
  assert.equal(normalizeEsploraUrl(''), null)
  assert.equal(normalizeEsploraUrl(null), null)
  assert.equal(normalizeEsploraUrl(undefined), null)
  assert.equal(normalizeEsploraUrl(' https://mempool.space/api/ '), 'https://mempool.space/api')
  assert.equal(normalizeEsploraUrl('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  for (const bad of ['not a url', 'ftp://example.com', 'https://user:pass@example.com', 'https://example.com/?a=1', 'https://example.com/#x']) {
    assert.throws(() => normalizeEsploraUrl(bad), /valid Esplora/)
  }
})

test('BIP84 zpub: converts SLIP-132 public key to public descriptors and derives known addresses', () => {
  const out = setupWatchWallet({ descriptor: BIP84_ZPUB, network: 'bitcoin' })
  assert.equal(out.network, 'bitcoin')
  assert.equal(out.nextReceive.address, BIP84_RECV_0)
  assert.equal(out.nextReceive.index, 0)
  assert.match(out.externalDescriptor, /^wpkh\(xpub/)
  assert.match(out.internalDescriptor, /^wpkh\(xpub.*\/1\/\*\)/)
  assert.equal(typeof out.changesetJson, 'string')
  assert.equal(out.balance.total, 0)

  // Check the change path too against the public BIP84 vector.
  const w = Wallet.create('bitcoin', out.externalDescriptor, out.internalDescriptor)
  try {
    assert.equal(w.peek_address('external', 0).address.toString(), BIP84_RECV_0)
    assert.equal(w.peek_address('external', 1).address.toString(), BIP84_RECV_1)
    assert.equal(w.peek_address('internal', 0).address.toString(), BIP84_CHANGE_0)
  } finally {
    w.free?.()
  }
})

test('BIP86 taproot descriptor: derives the public vector address and change path', () => {
  const out = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
  assert.equal(out.nextReceive.address, BIP86_RECV_0)
  assert.equal(out.nextReceive.index, 0)
  assert.match(out.externalDescriptor, /^tr\(/)
  assert.match(out.internalDescriptor, /\/1\/\*\)/)
  const persisted = Wallet.load(ChangeSet.from_json(out.changesetJson))
  try {
    assert.equal(persisted.peek_address('external', 0).address.toString(), BIP86_RECV_0)
    assert.equal(persisted.peek_address('external', 1).address.toString(), BIP86_RECV_1)
  } finally {
    persisted.free?.()
  }
})

test('BIP389 multipath descriptor resolves to receive and change descriptors', () => {
  const out = setupWatchWallet({ descriptor: `tr(${BIP86_XPUB}/<0;1>/*)`, network: 'bitcoin' })
  assert.equal(out.nextReceive.address, BIP86_RECV_0)
  assert.match(out.externalDescriptor, /\/0\/\*\)/)
  assert.match(out.internalDescriptor, /\/1\/\*\)/)
})

test('private keys and seed words are rejected without echoing them', () => {
  const cases = [
    { descriptor: `wpkh(${BIP84_XPRV}/0/*)`, secret: BIP84_XPRV },
    { descriptor: BIP84_ZPRV, secret: BIP84_ZPRV },
    { descriptor: `wpkh(${BIP84_WIF})`, secret: BIP84_WIF },
    { descriptor: SEED_PHRASE, secret: 'abandon abandon' },
  ]
  for (const { descriptor, secret } of cases) {
    assert.throws(
      () => setupWatchWallet({ descriptor, network: 'bitcoin' }),
      (err) => {
        assert.match(err.message, /watch-only|Private keys/)
        assert.equal(err.message.includes(secret), false)
        return true
      },
    )
  }
})

test('invalid descriptors fail with a safe message that does not echo the input', () => {
  const bad = 'wpkh(this-is-not-a-descriptor/0/*)'
  assert.throws(
    () => setupWatchWallet({ descriptor: bad, network: 'bitcoin' }),
    (err) => {
      assert.equal(err.message.includes('this-is-not-a-descriptor'), false)
      assert.match(err.message, /Could not read that descriptor/)
      return true
    },
  )
  assert.throws(() => setupWatchWallet({ descriptor: '', network: 'bitcoin' }), /Could not read/)
  assert.throws(() => setupWatchWallet({ descriptor: BIP86_DESC, network: 'dogecoin' }), /supported Bitcoin network/)
})

test('raw extended key network must match the selected network', () => {
  assert.throws(() => setupWatchWallet({ descriptor: BIP84_ZPUB, network: 'testnet' }), /different Bitcoin network/)
  assert.throws(() => setupWatchWallet({ descriptor: BIP86_XPUB, network: 'signet' }), /different Bitcoin network/)
})

test('descriptor without a change path needs an explicit change descriptor or multipath', () => {
  const single = `tr(${BIP86_XPUB}/0/*)`
  assert.match(resolveDescriptors({ descriptor: single, network: 'bitcoin' }).internal, /\/1\/\*\)/)
  assert.throws(
    () => resolveDescriptors({ descriptor: `tr(${BIP86_XPUB}/*)`, network: 'bitcoin' }),
    /change descriptor/,
  )
})

test('sync fetches balance/UTXO from the mocked Esplora and derives the next fresh receive address', async () => {
  const mock = await startMockEsplora()
  try {
    const setup = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
    const spk0 = spkOf(setup.nextReceive.address)
    const added = mock.addTx({ scriptPubKeyHex: spk0, valueSats: 150_000 })

    assert.equal(mock.requests.length, 0, 'setup must not call any backend')
    const synced = await syncWatchWallet({
      descriptor: setup.externalDescriptor,
      changeDescriptor: setup.internalDescriptor,
      network: 'bitcoin',
      changesetJson: setup.changesetJson,
      backendUrl: mock.url,
      stopGap: 2,
      parallelRequests: 1,
    })

    assert.equal(synced.balance.confirmed, 150_000)
    assert.equal(synced.balance.pending, 0)
    assert.equal(synced.balance.total, 150_000)
    assert.equal(synced.utxos.length, 1)
    assert.equal(synced.utxos[0].valueSats, 150_000)
    assert.equal(synced.utxos[0].txid, added.txid)
    assert.equal(synced.utxos[0].index, 0)
    assert.equal(synced.utxos[0].confirmed, true)
    assert.equal(synced.txs.length, 1)
    assert.equal(synced.txs[0].txid, added.txid)
    assert.equal(synced.txs[0].confirmed, true)
    assert.equal(synced.txs[0].height, 1)
    assert.equal(synced.txs[0].netSats, 150_000)
    assert.equal(synced.nextReceive.index, 1)
    assert.equal(synced.nextReceive.address, BIP86_RECV_1)
    assert.deepEqual(synced.reused, [])
    assert.equal(typeof synced.changesetJson, 'string')
    assert.ok(synced.changesetJson.length > setup.changesetJson.length)
    assert.ok(mock.requests.some((r) => r.includes('/scripthash/')))
  } finally {
    await mock.close()
  }
})

test('a later sync merges the changeset and discovers a new receipt at the next receive address', async () => {
  const mock = await startMockEsplora()
  try {
    const setup = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
    mock.addTx({ scriptPubKeyHex: spkOf(BIP86_RECV_0), valueSats: 150_000 })
    const first = await syncWatchWallet({
      descriptor: setup.externalDescriptor,
      changeDescriptor: setup.internalDescriptor,
      network: 'bitcoin',
      changesetJson: setup.changesetJson,
      backendUrl: mock.url,
      stopGap: 2,
      parallelRequests: 1,
    })

    mock.addBlock(2)
    mock.addTx({ scriptPubKeyHex: spkOf(first.nextReceive.address), valueSats: 50_000, height: 2 })
    const second = await syncWatchWallet({
      descriptor: first.externalDescriptor,
      changeDescriptor: first.internalDescriptor,
      network: 'bitcoin',
      changesetJson: first.changesetJson,
      backendUrl: mock.url,
      stopGap: 2,
      parallelRequests: 1,
    })

    assert.equal(second.balance.total, 200_000)
    assert.equal(second.utxos.length, 2)
    assert.deepEqual(second.utxos.map((u) => u.valueSats).sort((a, b) => a - b), [50_000, 150_000])
    assert.equal(second.txs.length, 2)
    assert.equal(second.nextReceive.index, 2)
    assert.notEqual(second.nextReceive.address, BIP86_RECV_0)
    assert.notEqual(second.nextReceive.address, BIP86_RECV_1)
    assert.deepEqual(second.reused, [])
  } finally {
    await mock.close()
  }
})

test('reused addresses are flagged when more than one output pays the same address', async () => {
  const mock = await startMockEsplora()
  try {
    const setup = setupWatchWallet({ descriptor: BIP84_ZPUB, network: 'bitcoin' })
    mock.addTx({ scriptPubKeyHex: spkOf(BIP84_RECV_0), values: [1_000, 2_000] })
    const synced = await syncWatchWallet({
      descriptor: setup.externalDescriptor,
      changeDescriptor: setup.internalDescriptor,
      network: 'bitcoin',
      changesetJson: setup.changesetJson,
      backendUrl: mock.url,
      stopGap: 2,
      parallelRequests: 1,
    })
    assert.equal(synced.balance.total, 3_000)
    assert.equal(synced.utxos.length, 2)
    assert.deepEqual(synced.reused, [{ address: BIP84_RECV_0, index: 0, keychain: 'external', count: 2 }])
  } finally {
    await mock.close()
  }
})

test('sync refuses to run without an explicit backend URL', async () => {
  const setup = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
  await assert.rejects(
    () =>
      syncWatchWallet({
        descriptor: setup.externalDescriptor,
        changeDescriptor: setup.internalDescriptor,
        network: 'bitcoin',
        changesetJson: setup.changesetJson,
      }),
    /No Bitcoin backend is configured/,
  )
})

test('backend errors are reported generically without leaking wallet data', async () => {
  const mock = await startMockEsplora()
  try {
    const setup = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
    mock.setFailAll(true)
    await assert.rejects(
      () =>
        syncWatchWallet({
          descriptor: setup.externalDescriptor,
          changeDescriptor: setup.internalDescriptor,
          network: 'bitcoin',
          changesetJson: setup.changesetJson,
          backendUrl: mock.url,
          stopGap: 2,
          parallelRequests: 1,
        }),
      (err) => {
        assert.match(err.message, /Could not sync with the Bitcoin backend/)
        assert.equal(err.message.includes(mock.url), false)
        assert.equal(err.message.includes(BIP86_RECV_0), false)
        return true
      },
    )
    assert.ok(mock.requests.length > 0)
  } finally {
    await mock.close()
  }
})

test('a mismatched changeset is rejected safely', async () => {
  const mock = await startMockEsplora()
  try {
    const a = setupWatchWallet({ descriptor: BIP86_DESC, network: 'bitcoin' })
    const b = setupWatchWallet({ descriptor: BIP84_ZPUB, network: 'bitcoin' })
    await assert.rejects(
      () =>
        syncWatchWallet({
          descriptor: b.externalDescriptor,
          changeDescriptor: b.internalDescriptor,
          network: 'bitcoin',
          changesetJson: a.changesetJson,
          backendUrl: mock.url,
          stopGap: 2,
          parallelRequests: 1,
        }),
      (err) => {
        assert.match(err.message, /does not match this descriptor/)
        assert.equal(err.message.includes(BIP86_RECV_0), false)
        assert.equal(err.message.includes(BIP86_XPUB), false)
        return true
      },
    )
  } finally {
    await mock.close()
  }
})
