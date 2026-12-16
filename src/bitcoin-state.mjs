/**
 * Pure JS helpers for the Bitcoin watch-only part of the vault document.
 * Kept separate from src/state.ts so Node tests can import them directly.
 * No secrets, no crypto here: only shape normalization and the v4 -> v5
 * migration that adds the `bitcoin` section.
 */
export const STATE_VERSION = 6

const NETWORKS = new Set(['bitcoin', 'testnet', 'testnet4', 'signet', 'regtest'])
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v) => (typeof v === 'string' ? v : '')
const strOrNull = (v) => (typeof v === 'string' ? v : null)
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const bool = (v) => v === true
const array = (v) => (Array.isArray(v) ? v : [])

function normalizeLabel(raw) {
  if (!isObj(raw)) return null
  if (raw.type !== 'tx' && raw.type !== 'addr' && raw.type !== 'output') return null
  if (typeof raw.ref !== 'string' || !raw.ref) return null
  if (typeof raw.label !== 'string') return null
  const label = { type: raw.type, ref: raw.ref, label: raw.label }
  if (typeof raw.origin === 'string' && raw.origin) label.origin = raw.origin
  return label
}

function normalizeBalance(raw) {
  const b = isObj(raw) ? raw : {}
  return {
    confirmed: num(b.confirmed),
    pending: num(b.pending),
    immature: num(b.immature),
    total: num(b.total),
  }
}

function normalizeNextReceive(raw) {
  const n = isObj(raw) ? raw : {}
  return { address: str(n.address), index: num(n.index) }
}

function normalizeUtxo(raw) {
  if (!isObj(raw)) return null
  return {
    outpoint: str(raw.outpoint),
    txid: str(raw.txid),
    vout: num(raw.vout),
    valueSats: num(raw.valueSats),
    address: strOrNull(raw.address),
    keychain: str(raw.keychain) || 'external',
    index: num(raw.index),
    confirmed: bool(raw.confirmed),
  }
}

function normalizeTx(raw) {
  if (!isObj(raw)) return null
  return {
    txid: str(raw.txid),
    netSats: num(raw.netSats),
    confirmed: bool(raw.confirmed),
    height: typeof raw.height === 'number' && Number.isFinite(raw.height) ? raw.height : null,
    time: typeof raw.time === 'number' && Number.isFinite(raw.time) ? raw.time : null,
  }
}

function normalizeReused(raw) {
  if (!isObj(raw)) return null
  return {
    address: str(raw.address),
    index: num(raw.index),
    keychain: str(raw.keychain) || 'external',
    count: num(raw.count),
  }
}

function normalizeBroadcastOutput(raw) {
  if (!isObj(raw)) return null
  const vout = num(raw.vout)
  if (!Number.isInteger(vout) || vout < 0) return null
  return {
    vout,
    address: strOrNull(raw.address),
    amountSats: num(raw.amountSats),
    role: raw.role === 'change' ? 'change' : 'recipient',
  }
}

function normalizeBroadcast(raw) {
  if (!isObj(raw)) return null
  const txid = str(raw.txid)
  if (!txid) return null
  return {
    txid,
    broadcastAt: str(raw.broadcastAt) || new Date(0).toISOString(),
    feeSats: num(raw.feeSats),
    feeRateSatVb: typeof raw.feeRateSatVb === 'number' && Number.isFinite(raw.feeRateSatVb) ? raw.feeRateSatVb : null,
    outputs: array(raw.outputs).map(normalizeBroadcastOutput).filter(Boolean),
  }
}

function normalizeSnapshot(raw) {
  if (!isObj(raw)) return null
  return {
    externalDescriptor: str(raw.externalDescriptor),
    internalDescriptor: str(raw.internalDescriptor),
    network: NETWORKS.has(raw.network) ? raw.network : 'bitcoin',
    balance: normalizeBalance(raw.balance),
    nextReceive: normalizeNextReceive(raw.nextReceive),
    utxos: array(raw.utxos).map(normalizeUtxo).filter((u) => u && u.outpoint),
    txs: array(raw.txs).map(normalizeTx).filter((t) => t && t.txid),
    reused: array(raw.reused).map(normalizeReused).filter((r) => r && r.address),
  }
}

export function normalizeBitcoinWallet(raw) {
  if (!isObj(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  return {
    id,
    name: str(raw.name) || 'Bitcoin wallet',
    network: NETWORKS.has(raw.network) ? raw.network : 'bitcoin',
    externalDescriptor: str(raw.externalDescriptor),
    internalDescriptor: str(raw.internalDescriptor),
    changesetJson: str(raw.changesetJson),
    lastSyncedAt: strOrNull(raw.lastSyncedAt),
    snapshot: normalizeSnapshot(raw.snapshot),
    labels: array(raw.labels).map(normalizeLabel).filter(Boolean),
    broadcasts: array(raw.broadcasts).map(normalizeBroadcast).filter(Boolean),
  }
}

export function emptyBitcoinState() {
  return { wallets: [] }
}

export function normalizeBitcoinState(raw) {
  const list = isObj(raw) && isObj(raw.bitcoin) ? array(raw.bitcoin.wallets) : []
  return { wallets: list.map(normalizeBitcoinWallet).filter(Boolean) }
}

export function isSupportedStateVersion(version) {
  return version === STATE_VERSION || version === 4 || version === 5
}

/**
 * Upgrade a supported stored state document (v4, v5 or v6) to the current version.
 * Adds `bitcoin` on v4, adds wallet `broadcasts` on v5 and leaves every other section untouched.
 */
export function migrateStateDocument(doc) {
  if (!isObj(doc) || !isSupportedStateVersion(doc.version)) return doc
  doc.version = STATE_VERSION
  doc.bitcoin = normalizeBitcoinState(doc)
  return doc
}
