/** Types for src/bitcoin-labels.mjs (pure BIP-329 label helpers). */
import type { Bip329Label } from './bitcoin-state.mjs'

export type LabelError = { line: number; reason: string }
export type LabelInput = { type: string; ref: string; label: string; origin?: string }
export type UtxoLike = { txid: string; vout: number; address?: string | null }
export type UtxoLabelLookup = { output: string | null; address: string | null; tx: string | null }

export declare function isValidLabelType(type: unknown): boolean
export declare function normalizeLabelRef(type: string, ref: unknown): string | null
export declare function labelKey(type: string, ref: unknown): string
export declare function parseBip329(text: string): { labels: Bip329Label[]; errors: LabelError[] }
export declare function exportBip329(labels: Bip329Label[]): string
export declare function findLabel(labels: Bip329Label[], type: string, ref: unknown): string | null
export declare function setLabel(labels: Bip329Label[], input: LabelInput): Bip329Label[]
export declare function removeLabel(labels: Bip329Label[], type: string, ref: unknown): Bip329Label[]
export declare function utxoLabels(labels: Bip329Label[], utxo: UtxoLike | null): UtxoLabelLookup
export declare function utxoCoinLabel(labels: Bip329Label[], utxo: UtxoLike | null): string | null

export type BroadcastOutputLike = { vout: number; role?: 'recipient' | 'change' }
export declare function autoLabelOutputs(
  labels: Bip329Label[],
  txid: string,
  outputs: BroadcastOutputLike[],
): Bip329Label[]
