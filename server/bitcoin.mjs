/**
 * Watch-only Bitcoin wallet support (Phase 1), built on BDK's official WASM bindings.
 *
 * Everything security-critical — descriptor parsing, address derivation, script/UTXO
 * tracking, sync state — is done by `@bitcoindevkit/bdk-wallet-node`. This module only
 * normalizes public inputs, rejects private material before it reaches BDK, calls
 * Esplora, and returns plain JSON for the encrypted vault.
 *
 * Rules: never accept private keys or seed words; never log or echo descriptors,
 * addresses, amounts or changesets in errors; never call a backend unless one was
 * explicitly configured by the caller.
 */
import { createHash } from 'node:crypto'
import { base58check } from '@scure/base'
import { Wallet, ChangeSet, EsploraClient } from '@bitcoindevkit/bdk-wallet-node'

export const NETWORKS = ['bitcoin', 'testnet', 'testnet4', 'signet', 'regtest']

const sha256 = (data) => new Uint8Array(createHash('sha256').update(data).digest())
const b58check = base58check(sha256)

const PRIVATE_MSG =
  'Private keys and seed words are not accepted. Levels is watch-only — paste only a public descriptor or xpub/zpub.'
const INVALID_MSG =
  'Could not read that descriptor. Paste a public Sparrow descriptor (with /0/*) or an xpub/zpub.'
export const NOT_CONFIGURED_MSG = 'No Bitcoin backend is configured yet. Add an Esplora URL in Bitcoin settings first.'
const URL_MSG = 'Enter a valid Esplora backend URL (http:// or https://).'

const PRIVATE_KEY_TOKEN = /(?:^|[^A-Za-z0-9])(?:x|t|y|z|u|v|Y|Z|U|V)prv[1-9A-HJ-NP-Za-km-z]{20,}/
const WIF_TOKEN = /(?:^|[(,;])\s*(?:5[1-9A-HJ-NP-Za-km-z]{50}|[KL][1-9A-HJ-NP-Za-km-z]{51})\s*(?=$|[),;])/
const SEED_PHRASE = /^(?:[a-zA-Z]{3,}\s+){11,}[a-zA-Z]{3,}$/

/** SLIP-132 public extended key versions we accept (normalized to xpub/tpub). */
const PUBLIC_VERSIONS = {
  xpub: { version: '0488b21e', kind: 'xpub', networkKind: 'main', wrap: 'wpkh' },
  ypub: { version: '049d7cb2', kind: 'ypub', networkKind: 'main', wrap: 'sh-wpkh' },
  zpub: { version: '04b24746', kind: 'zpub', networkKind: 'main', wrap: 'wpkh' },
  tpub: { version: '043587cf', kind: 'tpub', networkKind: 'test', wrap: 'wpkh' },
  upub: { version: '044a5262', kind: 'upub', networkKind: 'test', wrap: 'sh-wpkh' },
  vpub: { version: '045f1cf6', kind: 'vpub', networkKind: 'test', wrap: 'wpkh' },
}
const VERSION_TO_KIND = Object.fromEntries(Object.values(PUBLIC_VERSIONS).map((v) => [v.version, v]))
const CANONICAL_VERSION = { main: '0488b21e', test: '043587cf' }

const stripChecksum = (s) => s.replace(/#[0-9a-z]+$/i, '')
const stripWhitespace = (s) => s.trim()

function assertPublicText(text) {
  if (typeof text !== 'string') throw new Error(INVALID_MSG)
  const t = text.trim()
  if (!t || t.length > 4000 || /[\x00-\x1f\x7f]/.test(t)) throw new Error(INVALID_MSG)
  if (PRIVATE_KEY_TOKEN.test(t) || WIF_TOKEN.test(t) || SEED_PHRASE.test(t)) throw new Error(PRIVATE_MSG)
  return t
}

function isSeedOrPrivateOnly(text) {
  return PRIVATE_KEY_TOKEN.test(text) || WIF_TOKEN.test(text) || SEED_PHRASE.test(text)
}

/** Normalize an Esplora REST base URL. No defaults; returns null for blank input. */
export function normalizeEsploraUrl(input) {
  if (input == null) return null
  if (typeof input !== 'string') throw new Error(URL_MSG)
  const raw = input.trim()
  if (!raw) return null
  if (raw.length > 2048 || /[\s\x00-\x1f\x7f]/.test(raw)) throw new Error(URL_MSG)
  let u
  try {
    u = new URL(raw)
  } catch {
    throw new Error(URL_MSG)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(URL_MSG)
  if (!u.hostname || u.username || u.password || u.search || u.hash) throw new Error(URL_MSG)
  const path = u.pathname.replace(/\/+$/, '')
  return `${u.origin}${path}`
}

export function assertNetwork(network) {
  if (!NETWORKS.includes(network)) throw new Error('Choose a supported Bitcoin network.')
  return network
}

const isTestNetwork = (network) => network !== 'bitcoin'

/**
 * Turn a pasted public xpub/zpub (or descriptor pair/multipath) into canonical
 * public external + change descriptors. Throws safe errors only.
 */
export function resolveDescriptors({ descriptor, changeDescriptor, network = 'bitcoin' } = {}) {
  const net = assertNetwork(network)
  if (typeof descriptor !== 'string' || !descriptor.trim()) throw new Error(INVALID_MSG)
  const extRaw = descriptor.trim()
  const intRaw = typeof changeDescriptor === 'string' && changeDescriptor.trim() ? changeDescriptor.trim() : null

  if (isSeedOrPrivateOnly(extRaw) || (intRaw && isSeedOrPrivateOnly(intRaw))) throw new Error(PRIVATE_MSG)

  // Raw extended public key (xpub/tpub/zpub/vpub/ypub/upub).
  if (!/[()@#*/<>;'"`\s]/.test(extRaw) && !intRaw) {
    let decoded
    try {
      decoded = b58check.decode(extRaw)
    } catch {
      decoded = null
    }
    if (decoded && decoded.length === 78) {
      const versionHex = Buffer.from(decoded.slice(0, 4)).toString('hex')
      const info = VERSION_TO_KIND[versionHex]
      if (!info) throw new Error(INVALID_MSG)
      if ((info.networkKind === 'main') !== !isTestNetwork(net)) {
        throw new Error('That extended key is for a different Bitcoin network than the one selected.')
      }
      const payload = new Uint8Array(decoded)
      payload.set(Buffer.from(CANONICAL_VERSION[info.networkKind], 'hex'), 0)
      const canonical = b58check.encode(payload)
      const wrap = (inner) => (info.wrap === 'sh-wpkh' ? `sh(wpkh(${inner}))` : `wpkh(${inner})`)
      const external = wrap(`${canonical}/0/*`)
      const internal = wrap(`${canonical}/1/*`)
      return createAndNormalize(net, external, internal, { external, internal })
    }
  }

  // A pair may be pasted as two lines in one field.
  if (!intRaw) {
    const lines = extRaw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length === 2) {
      return createAndNormalize(net, lines[0], lines[1], { external: lines[0], internal: lines[1] })
    }
    if (lines.length > 2) throw new Error(INVALID_MSG)
  }

  const external = assertPublicText(extRaw)

  // BIP-389 multipath descriptor, e.g. wpkh(xpub.../<0;1>/*).
  if (external.includes('<0;1>')) {
    if (intRaw) throw new Error(INVALID_MSG)
    let wallet
    try {
      wallet = Wallet.create_from_two_path_descriptor(net, external)
    } catch {
      throw new Error(INVALID_MSG)
    }
    try {
      const pubExt = wallet.public_descriptor('external')
      const pubInt = wallet.public_descriptor('internal')
      const expectExt = external.replace(/<0;1>/g, '0')
      const expectInt = external.replace(/<0;1>/g, '1')
      if (
        stripChecksum(stripWhitespace(pubExt)) !== stripChecksum(stripWhitespace(expectExt)) ||
        stripChecksum(stripWhitespace(pubInt)) !== stripChecksum(stripWhitespace(expectInt))
      ) {
        throw new Error(PRIVATE_MSG)
      }
      return { external: pubExt, internal: pubInt, network: net }
    } finally {
      wallet.free?.()
    }
  }

  let internal = intRaw ? assertPublicText(intRaw) : null
  if (!internal) {
    const clean = stripChecksum(external)
    if (!/\/0\/\*(\)?)$/.test(clean)) {
      throw new Error(
        'Paste the change descriptor too, or a receive descriptor ending in /0/*, or a <0;1> multipath descriptor.',
      )
    }
    internal = clean.replace(/\/0\/\*(\)?)$/, '/1/*$1')
  }
  return createAndNormalize(net, external, internal, { external, internal })
}

function createAndNormalize(net, external, internal, inputs) {
  let wallet
  try {
    wallet = Wallet.create(net, external, internal)
  } catch {
    throw new Error(INVALID_MSG)
  }
  try {
    const pubExt = wallet.public_descriptor('external')
    const pubInt = wallet.public_descriptor('internal')
    if (inputs) {
      if (
        stripChecksum(stripWhitespace(pubExt)) !== stripChecksum(stripWhitespace(inputs.external)) ||
        stripChecksum(stripWhitespace(pubInt)) !== stripChecksum(stripWhitespace(inputs.internal))
      ) {
        throw new Error(PRIVATE_MSG)
      }
    }
    return { external: pubExt, internal: pubInt, network: net }
  } finally {
    wallet.free?.()
  }
}

export function openWallet({ pair, changesetJson }) {
  if (!changesetJson) {
    try {
      return Wallet.create(pair.network, pair.external, pair.internal)
    } catch {
      throw new Error('Stored wallet data does not match this descriptor.')
    }
  }
  let base
  try {
    base = ChangeSet.from_json(changesetJson)
  } catch {
    throw new Error('Stored wallet sync state could not be read.')
  }
  try {
    return Wallet.load(base, pair.external, pair.internal)
  } catch {
    throw new Error('Stored wallet data does not match this descriptor.')
  }
}

export function takeMergedChangeset(wallet, baseJson) {
  const staged = wallet.take_staged()
  if (!staged) {
    if (!baseJson) return null
    try {
      return ChangeSet.from_json(baseJson)
    } catch {
      throw new Error('Stored wallet sync state could not be read.')
    }
  }
  if (!baseJson) return staged
  let merged
  try {
    merged = ChangeSet.from_json(baseJson)
  } catch {
    throw new Error('Stored wallet sync state could not be read.')
  }
  merged.merge(staged)
  return merged
}

const sats = (amount) => Number(amount.to_sat())

function isConfirmed(chainPosition) {
  return !!chainPosition?.is_confirmed
}

function chainHeight(chainPosition) {
  const h = chainPosition?.anchor?.block_id?.height ?? chainPosition?.confirmation_height_upper_bound
  return typeof h === 'number' ? h : null
}

function chainTime(chainPosition) {
  const t = chainPosition?.anchor?.confirmation_time
  return typeof t === 'bigint' || typeof t === 'number' ? Number(t) : null
}

function spkKey(spk) {
  if (!spk) return null
  const kc = spk[0] ?? spk.keychain
  const idx = spk[1] ?? spk.index
  if (typeof kc !== 'string' || typeof idx !== 'number') return null
  return { keychain: kc, index: idx }
}

function buildSnapshot(wallet, pair) {
  const balance = wallet.balance
  const confirmed = sats(balance.confirmed)
  const trustedPending = sats(balance.trusted_pending)
  const untrustedPending = sats(balance.untrusted_pending)
  const immature = sats(balance.immature)
  const total = sats(balance.total)

  const txByid = new Map()
  const txs = []
  for (const wt of wallet.transactions()) {
    const txid = wt.txid.toString()
    const chain = wt.chain_position
    const confirmedTx = isConfirmed(chain)
    let netSats = 0
    try {
      const details = wallet.tx_details(wt.txid)
      if (details) netSats = Number(details.balance_delta_sat)
    } catch {
      /* leave net at 0 */
    }
    const row = {
      txid,
      netSats,
      confirmed: confirmedTx,
      height: chainHeight(chain),
      time: chainTime(chain),
    }
    txs.push(row)
    txByid.set(txid, row)
  }
  txs.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.time ?? 0) - (a.time ?? 0))

  const utxos = []
  for (const u of wallet.list_unspent()) {
    const txid = u.outpoint.txid.toString()
    const confirmedUtxo = txByid.get(txid)?.confirmed ?? false
    let address = null
    try {
      address = wallet.peek_address(u.keychain, u.derivation_index).address.toString()
    } catch {
      address = null
    }
    utxos.push({
      outpoint: u.outpoint.toString(),
      txid,
      vout: u.outpoint.vout,
      valueSats: sats(u.txout.value),
      address,
      keychain: u.keychain,
      index: u.derivation_index,
      confirmed: confirmedUtxo,
    })
  }
  utxos.sort((a, b) => b.valueSats - a.valueSats || a.outpoint.localeCompare(b.outpoint))

  // Reused addresses: more than one wallet output paid to the same derived address.
  const counts = new Map()
  for (const wt of wallet.transactions()) {
    const outputs = wt.tx?.output ?? []
    for (const out of outputs) {
      const key = spkKey(wallet.derivation_of_spk(out.script_pubkey))
      if (!key) continue
      const id = `${key.keychain}:${key.index}`
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  const reused = []
  for (const [id, count] of counts) {
    if (count < 2) continue
    const [keychain, indexStr] = id.split(':')
    const index = Number(indexStr)
    let address = null
    try {
      address = wallet.peek_address(keychain, index).address.toString()
    } catch {
      address = null
    }
    if (address) reused.push({ address, index, keychain, count })
  }
  reused.sort((a, b) => b.count - a.count || a.index - b.index)

  const next = wallet.next_unused_address('external')
  const nextReceive = { address: next.address.toString(), index: next.index }

  return {
    externalDescriptor: pair.external,
    internalDescriptor: pair.internal,
    network: pair.network,
    balance: {
      confirmed,
      pending: trustedPending + untrustedPending,
      immature,
      total,
    },
    nextReceive,
    utxos,
    txs,
    reused,
  }
}

/**
 * Validate a watch-only descriptor and derive the first receive address without any
 * network call. Returns the initial encrypted-vault payload (descriptors + changeset).
 */
export function setupWatchWallet({ descriptor, changeDescriptor, network = 'bitcoin' } = {}) {
  const pair = resolveDescriptors({ descriptor, changeDescriptor, network })
  const wallet = openWallet({ pair, changesetJson: null })
  try {
    const next = wallet.next_unused_address('external')
    const snapshot = {
      externalDescriptor: pair.external,
      internalDescriptor: pair.internal,
      network: pair.network,
      balance: { confirmed: 0, pending: 0, immature: 0, total: 0 },
      nextReceive: { address: next.address.toString(), index: next.index },
      utxos: [],
      txs: [],
      reused: [],
    }
    const merged = takeMergedChangeset(wallet, null)
    return { ...snapshot, changesetJson: merged ? merged.to_json() : null }
  } finally {
    wallet.free?.()
  }
}

/**
 * Sync a watch-only wallet against an explicitly configured Esplora backend.
 * Returns the new snapshot plus the merged changeset to persist in the vault.
 */
export async function syncWatchWallet({
  descriptor,
  changeDescriptor,
  network = 'bitcoin',
  changesetJson = null,
  backendUrl,
  stopGap = 10,
  parallelRequests = 4,
} = {}) {
  if (!backendUrl) throw new Error(NOT_CONFIGURED_MSG)
  const baseUrl = normalizeEsploraUrl(backendUrl)
  if (!baseUrl) throw new Error(NOT_CONFIGURED_MSG)
  const pair = resolveDescriptors({ descriptor, changeDescriptor, network })
  const wallet = openWallet({ pair, changesetJson })
  let client = null
  try {
    client = new EsploraClient(baseUrl, 1)
    let update
    try {
      update = await client.full_scan(wallet.start_full_scan(), Math.max(1, stopGap), Math.max(1, parallelRequests))
    } catch {
      throw new Error('Could not sync with the Bitcoin backend. Check the Esplora URL and try again.')
    }
    wallet.apply_update(update)
    const snapshot = buildSnapshot(wallet, pair)
    const merged = takeMergedChangeset(wallet, changesetJson)
    return { ...snapshot, changesetJson: merged ? merged.to_json() : changesetJson }
  } finally {
    client?.free?.()
    wallet?.free?.()
  }
}
