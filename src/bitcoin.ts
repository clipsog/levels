/**
 * Browser-side Bitcoin watch-only client: talks only to the guarded localhost
 * /api/bitcoin/* routes and stores state inside the encrypted Levels vault.
 * Never logs descriptors, addresses, amounts or changesets.
 */
import { uid } from './format'
import type { BitcoinNetwork, BitcoinSnapshot, BitcoinWallet, Bip329Label } from './state'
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
