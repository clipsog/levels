/**
 * Browser-side Bitcoin watch-only client: talks only to the guarded localhost
 * /api/bitcoin/* routes and stores state inside the encrypted Levels vault.
 * Never logs descriptors, addresses, amounts or changesets.
 */
import { uid } from './format'
import type {
  BitcoinBroadcast,
  BitcoinBroadcastOutput,
  BitcoinNetwork,
  BitcoinSnapshot,
  BitcoinWallet,
  Bip329Label,
} from './state'
import { autoLabelOutputs } from './bitcoin-labels.mjs'
import { commit, s } from './store'

export type BitcoinSettings = {
  configured: boolean
  url: string | null
  allowMainnetSend: boolean
  updatedAt: string | null
}

export type BitcoinSettingsResult = { settings?: BitcoinSettings; error?: string }

const HDR = { 'x-levels': '1' }

async function api(
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? HDR : { ...HDR, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let data: Record<string, unknown> = {}
    try {
      const parsed: unknown = await res.json()
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>
      }
    } catch {
      /* empty or non-JSON response */
    }
    return { status: res.status, data }
  } catch {
    return { status: 0, data: { error: 'Levels server is not reachable.' } }
  }
}

export async function getBitcoinSettings(): Promise<BitcoinSettingsResult> {
  const r = await api('GET', '/api/bitcoin/settings')
  if (r.status !== 200) return { error: String(r.data.error ?? 'Could not load Bitcoin settings.') }
  return { settings: normalizeSettings(r.data) }
}

export async function saveBitcoinSettings(url: string): Promise<BitcoinSettingsResult> {
  const r = await api('PUT', '/api/bitcoin/settings', { url })
  if (r.status !== 200) return { error: String(r.data.error ?? 'Could not save that Esplora URL.') }
  return { settings: normalizeSettings(r.data) }
}

export async function clearBitcoinSettings(): Promise<BitcoinSettingsResult> {
  const r = await api('DELETE', '/api/bitcoin/settings')
  if (r.status !== 200) return { error: String(r.data.error ?? 'Could not clear Bitcoin settings.') }
  return { settings: normalizeSettings(r.data) }
}

export type BitcoinSendOutput = {
  vout: number
  address: string | null
  amountSats: number
  role: 'recipient' | 'change'
  scriptPubKeyHex?: string
  keychain?: string | null
  index?: number | null
}

export type BitcoinSendDraft = {
  network: BitcoinNetwork
  txid: string
  psbtBase64: string
  feeSats: number
  feeRateSatVb: number
  outputs: BitcoinSendOutput[]
  changesetJson?: string | null
}

function findWallet(walletId: string): BitcoinWallet | undefined {
  return s().bitcoin.wallets.find((w) => w.id === walletId)
}

export async function verifyBitcoinSignedSend(
  walletId: string,
  draft: Pick<BitcoinSendDraft, 'txid' | 'psbtBase64'>,
  signedPsbtBase64: string,
): Promise<{ txid?: string; feeSats?: number | null; error?: string }> {
  const wallet = findWallet(walletId)
  if (!wallet) return { error: 'That wallet is not in this vault.' }
  if (!draft || typeof draft.psbtBase64 !== 'string' || !draft.psbtBase64 || typeof draft.txid !== 'string') {
    return { error: 'Build the transaction again before verifying a signed PSBT.' }
  }
  const r = await api('POST', '/api/bitcoin/send/verify', {
    network: wallet.network,
    descriptor: wallet.externalDescriptor,
    changeDescriptor: wallet.internalDescriptor,
    unsignedPsbtBase64: draft.psbtBase64,
    signedPsbtBase64,
  })
  if (r.status !== 200 || r.data.ok !== true || typeof r.data.txid !== 'string') {
    return { error: String(r.data.error ?? 'Could not verify that signed PSBT.') }
  }
  if (r.data.txid !== draft.txid) {
    return { error: 'The signed PSBT does not match the reviewed transaction.' }
  }
  return {
    txid: r.data.txid,
    feeSats: typeof r.data.feeSats === 'number' && Number.isFinite(r.data.feeSats) ? r.data.feeSats : null,
  }
}

export async function broadcastBitcoinSend(
  walletId: string,
  draft: BitcoinSendDraft,
  signedPsbtBase64: string,
): Promise<{ txid?: string; error?: string }> {
  const wallet = findWallet(walletId)
  if (!wallet) return { error: 'That wallet is not in this vault.' }
  if (!draft || typeof draft.txid !== 'string' || typeof draft.psbtBase64 !== 'string' || !Array.isArray(draft.outputs)) {
    return { error: 'Build the transaction again before broadcasting.' }
  }
  const r = await api('POST', '/api/bitcoin/send/broadcast', {
    network: wallet.network,
    descriptor: wallet.externalDescriptor,
    changeDescriptor: wallet.internalDescriptor,
    unsignedPsbtBase64: draft.psbtBase64,
    signedPsbtBase64,
    confirm: true,
  })
  if (r.status !== 200 || r.data.ok !== true || typeof r.data.txid !== 'string') {
    return { error: String(r.data.error ?? 'Could not broadcast that transaction.') }
  }
  if (r.data.txid !== draft.txid) {
    return { error: 'The broadcast transaction did not match the reviewed transaction.' }
  }
  const txid = r.data.txid
  const outputs: BitcoinBroadcastOutput[] = draft.outputs
    .filter((o) => o && Number.isSafeInteger(o.vout) && o.vout >= 0)
    .map((o) => ({
      vout: o.vout,
      address: typeof o.address === 'string' ? o.address : null,
      amountSats: Number.isFinite(o.amountSats) ? Math.round(o.amountSats) : 0,
      role: o.role === 'change' ? 'change' : 'recipient',
    }))
  const feeSats =
    typeof r.data.feeSats === 'number' && Number.isFinite(r.data.feeSats)
      ? Math.round(r.data.feeSats)
      : Number.isFinite(draft.feeSats)
        ? Math.round(draft.feeSats)
        : 0
  const broadcast: BitcoinBroadcast = {
    txid,
    broadcastAt: new Date().toISOString(),
    feeSats,
    feeRateSatVb: typeof draft.feeRateSatVb === 'number' && Number.isFinite(draft.feeRateSatVb) ? draft.feeRateSatVb : null,
    outputs,
  }
  wallet.broadcasts = [broadcast, ...(wallet.broadcasts ?? []).filter((b) => b.txid !== txid)]
  wallet.labels = autoLabelOutputs(wallet.labels, txid, outputs)
  commit()
  return { txid }
}

export type BitcoinFeeRate = { blocks: number; satPerVb: number }

export async function getBitcoinFeeEstimates(): Promise<{ rates?: BitcoinFeeRate[]; notConfigured?: boolean; error?: string }> {
  const r = await api('GET', '/api/bitcoin/fee-estimates')
  if (r.status !== 200) return { error: String(r.data.error ?? 'Could not load fee estimates.') }
  if (r.data.ok === false) {
    if (r.data.code === 'not-configured') return { notConfigured: true, error: String(r.data.error ?? 'No Bitcoin backend is configured.') }
    return { error: String(r.data.error ?? 'Could not load fee estimates.') }
  }
  if (!Array.isArray(r.data.rates)) return { error: 'Fee estimates could not be read.' }
  const rates: BitcoinFeeRate[] = []
  for (const raw of r.data.rates) {
    if (!raw || typeof raw !== 'object') continue
    if (typeof raw.blocks !== 'number' || typeof raw.satPerVb !== 'number') continue
    rates.push({ blocks: raw.blocks, satPerVb: raw.satPerVb })
  }
  if (!rates.length) return { error: 'No fee estimates were returned.' }
  return { rates }
}

export async function buildBitcoinSend(
  walletId: string,
  input: { recipients: { address: string; amountSats: number }[]; selectedOutpoints?: string[] | null; feeRateSatVb?: number | null },
): Promise<{ draft?: BitcoinSendDraft; error?: string }> {
  const wallet = findWallet(walletId)
  if (!wallet) return { error: 'That wallet is not in this vault.' }
  if (!Array.isArray(input.recipients) || input.recipients.length === 0) return { error: 'Add at least one recipient.' }
  for (const recipient of input.recipients) {
    if (!recipient || typeof recipient.address !== 'string' || !recipient.address.trim()) return { error: 'Enter a valid recipient address.' }
    if (!Number.isSafeInteger(recipient.amountSats) || recipient.amountSats <= 0) return { error: 'Enter an amount in sats greater than zero.' }
  }
  if (input.feeRateSatVb !== undefined && input.feeRateSatVb !== null && (!Number.isFinite(input.feeRateSatVb) || input.feeRateSatVb <= 0)) {
    return { error: 'Enter a fee rate in sat/vB greater than zero.' }
  }
  const r = await api('POST', '/api/bitcoin/send/build', {
    network: wallet.network,
    descriptor: wallet.externalDescriptor,
    changeDescriptor: wallet.internalDescriptor,
    changesetJson: wallet.changesetJson || null,
    recipients: input.recipients.map((recipient) => ({ address: recipient.address.trim(), amountSats: recipient.amountSats })),
    selectedOutpoints: input.selectedOutpoints ?? null,
    feeRateSatVb: input.feeRateSatVb ?? null,
  })
  const draftRaw = r.data.draft as unknown as BitcoinSendDraft
  if (
    r.status !== 200 ||
    r.data.ok !== true ||
    !draftRaw ||
    typeof draftRaw.txid !== 'string' ||
    typeof draftRaw.psbtBase64 !== 'string'
  ) {
    return { error: String(r.data.error ?? 'Could not build that transaction.') }
  }
  const draft = draftRaw
  if (typeof draft.changesetJson === 'string') wallet.changesetJson = draft.changesetJson
  commit()
  return { draft }
}

function normalizeSettings(raw: Record<string, unknown>): BitcoinSettings {
  return {
    configured: raw.configured === true,
    url: typeof raw.url === 'string' ? raw.url : null,
    allowMainnetSend: raw.allowMainnetSend === true,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  }
}

type WalletPayload = {
  externalDescriptor: string
  internalDescriptor: string
  network: BitcoinNetwork
  balance: BitcoinSnapshot['balance']
  nextReceive: BitcoinSnapshot['nextReceive']
  utxos: BitcoinSnapshot['utxos']
  txs: BitcoinSnapshot['txs']
  reused: BitcoinSnapshot['reused']
  changesetJson: string | null
}

function snapshotOf(payload: WalletPayload): BitcoinSnapshot {
  return {
    externalDescriptor: payload.externalDescriptor,
    internalDescriptor: payload.internalDescriptor,
    network: payload.network,
    balance: payload.balance,
    nextReceive: payload.nextReceive,
    utxos: payload.utxos,
    txs: payload.txs,
    reused: payload.reused,
  }
}

export async function addBitcoinWallet(input: {
  name: string
  network: BitcoinNetwork
  descriptor: string
  changeDescriptor?: string
}): Promise<{ error: string | null; id?: string }> {
  const r = await api('POST', '/api/bitcoin/setup', {
    descriptor: input.descriptor,
    changeDescriptor: input.changeDescriptor?.trim() ? input.changeDescriptor : undefined,
    network: input.network,
  })
  if (r.status !== 200 || r.data.ok !== true) {
    return { error: String(r.data.error ?? 'Could not set up that watch-only wallet.') }
  }
  const payload = r.data.wallet as unknown as WalletPayload
  const wallet: BitcoinWallet = {
    id: uid(),
    name: input.name.trim() || 'Bitcoin wallet',
    network: payload.network ?? input.network,
    externalDescriptor: payload.externalDescriptor,
    internalDescriptor: payload.internalDescriptor,
    changesetJson: payload.changesetJson ?? '',
    lastSyncedAt: null,
    snapshot: snapshotOf(payload),
    labels: [],
    broadcasts: [],
  }
  s().bitcoin.wallets.push(wallet)
  commit()
  return { error: null, id: wallet.id }
}

export async function syncBitcoinWallet(walletId: string): Promise<string | null> {
  const wallet = s().bitcoin.wallets.find((w) => w.id === walletId)
  if (!wallet) return 'That wallet is not in this vault.'
  const r = await api('POST', '/api/bitcoin/sync', {
    descriptor: wallet.externalDescriptor,
    changeDescriptor: wallet.internalDescriptor,
    network: wallet.network,
    changesetJson: wallet.changesetJson || null,
    stopGap: 10,
    parallelRequests: 4,
  })
  if (r.status !== 200 || r.data.ok !== true) {
    return String(r.data.error ?? 'Could not sync with the Bitcoin backend.')
  }
  const payload = r.data.wallet as unknown as WalletPayload
  wallet.changesetJson = payload.changesetJson ?? wallet.changesetJson
  wallet.snapshot = snapshotOf(payload)
  wallet.lastSyncedAt = new Date().toISOString()
  commit()
  return null
}

export function removeBitcoinWallet(walletId: string): void {
  const list = s().bitcoin.wallets
  const next = list.filter((w) => w.id !== walletId)
  if (next.length === list.length) return
  s().bitcoin.wallets = next
  commit()
}

export function saveWalletLabels(walletId: string, labels: Bip329Label[]): void {
  const wallet = s().bitcoin.wallets.find((w) => w.id === walletId)
  if (!wallet) return
  wallet.labels = labels
  commit()
}

export function satsText(sats: number): string {
  return `${Math.round(sats).toLocaleString('en-CA')} sats`
}

export function btcText(sats: number): string {
  return (sats / 100_000_000).toFixed(8)
}

export function networkText(network: BitcoinNetwork): string {
  if (network === 'testnet') return 'Testnet3'
  if (network === 'testnet4') return 'Testnet4'
  if (network === 'bitcoin') return 'Bitcoin'
  return network[0].toUpperCase() + network.slice(1)
}

export function selfCustodySats(): number {
  return s().bitcoin.wallets.reduce((sum, w) => sum + (w.snapshot?.balance.total ?? 0), 0)
}
