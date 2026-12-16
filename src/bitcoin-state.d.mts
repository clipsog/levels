/** Types for src/bitcoin-state.mjs (pure JS state normalization/migration). */
export type BitcoinNetwork = 'bitcoin' | 'testnet' | 'testnet4' | 'signet' | 'regtest'
export type BitcoinBalance = { confirmed: number; pending: number; immature: number; total: number }
export type BitcoinNextReceive = { address: string; index: number }
export type BitcoinUtxo = {
  outpoint: string
  txid: string
  vout: number
  valueSats: number
  address: string | null
  keychain: string
  index: number
  confirmed: boolean
}
export type BitcoinTx = {
  txid: string
  netSats: number
  confirmed: boolean
  height: number | null
  time: number | null
}
export type BitcoinReusedAddress = { address: string; index: number; keychain: string; count: number }
export type BitcoinSnapshot = {
  externalDescriptor: string
  internalDescriptor: string
  network: BitcoinNetwork
  balance: BitcoinBalance
  nextReceive: BitcoinNextReceive
  utxos: BitcoinUtxo[]
  txs: BitcoinTx[]
  reused: BitcoinReusedAddress[]
}
export type Bip329Label = { type: 'tx' | 'addr' | 'output'; ref: string; label: string; origin?: string }
export type BitcoinBroadcastOutput = { vout: number; address: string | null; amountSats: number; role: 'recipient' | 'change' }
export type BitcoinBroadcast = {
  txid: string
  broadcastAt: string
  feeSats: number
  feeRateSatVb: number | null
  outputs: BitcoinBroadcastOutput[]
}
export type BitcoinWallet = {
  id: string
  name: string
  network: BitcoinNetwork
  externalDescriptor: string
  internalDescriptor: string
  changesetJson: string
  lastSyncedAt: string | null
  snapshot: BitcoinSnapshot | null
  labels: Bip329Label[]
  broadcasts: BitcoinBroadcast[]
}
export type BitcoinState = { wallets: BitcoinWallet[] }

export declare const STATE_VERSION: 6
export declare function normalizeBitcoinWallet(raw: unknown): BitcoinWallet | null
export declare function emptyBitcoinState(): BitcoinState
export declare function normalizeBitcoinState(raw: unknown): BitcoinState
export declare function isSupportedStateVersion(version: unknown): boolean
export declare function migrateStateDocument<T extends object>(doc: T): T
