/**
 * Phase 2 Bitcoin send helpers. Everything security-critical is delegated to
 * BDK (`@bitcoindevkit/bdk-wallet-node`): address parsing/network checks,
 * recipient scripts, fee rates, coin selection/coin control, fresh change and
 * PSBT construction. Errors never echo descriptors, addresses, amounts or PSBTs.
 */
import { Address, Amount, EsploraClient, FeeRate, OutPoint, Psbt, Recipient, SignOptions } from '@bitcoindevkit/bdk-wallet-node'
import {
  NOT_CONFIGURED_MSG,
  assertNetwork,
  normalizeEsploraUrl,
  openWallet,
  resolveDescriptors,
  takeMergedChangeset,
} from './bitcoin.mjs'

const FEE_TARGETS = [1, 2, 3, 6, 12, 24, 144, 504, 1008]
const MAX_RECIPIENTS = 20
const MAX_FEE_RATE = 100_000
const MAINNET_DISABLED_MSG =
  'Mainnet sending is disabled. Enable mainnet sending in Bitcoin settings first.'

export function assertMainnetSendAllowed(network, settings) {
  if (network === 'bitcoin' && settings?.allowMainnetSend !== true) {
    throw new Error(MAINNET_DISABLED_MSG)
  }
}

export function isMainnetDisabledError(message) {
  return message === MAINNET_DISABLED_MSG
}

/** Fetch suggested sat/vB rates from the configured Esplora backend through BDK. */
export async function fetchFeeEstimates({ backendUrl } = {}) {
  if (!backendUrl) throw new Error(NOT_CONFIGURED_MSG)
  const baseUrl = normalizeEsploraUrl(backendUrl)
  if (!baseUrl) throw new Error(NOT_CONFIGURED_MSG)
  let client = null
  try {
    client = new EsploraClient(baseUrl, 1)
    let estimates
    try {
      estimates = await client.get_fee_estimates()
    } catch {
      throw new Error('Could not fetch fee estimates from the Bitcoin backend. Enter a fee rate manually or try again.')
    }
    const rates = []
    for (const blocks of FEE_TARGETS) {
      let value
      try {
        value = estimates.get(blocks)
      } catch {
        value = undefined
      }
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        rates.push({ blocks, satPerVb: Math.min(MAX_FEE_RATE, Math.max(1, Math.ceil(value))) })
      }
    }
    if (!rates.length) {
      throw new Error('Fee estimates were not available from the Bitcoin backend. Enter a fee rate manually.')
    }
    return rates
  } finally {
    client?.free?.()
  }
}

function parseFeeRate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error('Enter a fee rate in sat/vB greater than zero.')
  }
  const rate = Math.ceil(value)
  if (rate > MAX_FEE_RATE) throw new Error('That fee rate is too high.')
  return rate
}

function parseRecipients(raw, network) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Add at least one recipient address and amount.')
  }
  if (raw.length > MAX_RECIPIENTS) throw new Error('Too many recipients for one transaction.')
  return raw.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Enter a valid recipient address and amount.')
    const addressText = typeof item.address === 'string' ? item.address.trim() : ''
    if (!addressText) throw new Error('Enter a valid recipient address.')
    let address
    try {
      address = Address.from_string(addressText, network)
    } catch {
      throw new Error('Enter a valid recipient address for this wallet’s Bitcoin network.')
    }
    const amountSats = item.amountSats
    if (!Number.isSafeInteger(amountSats) || amountSats <= 0) {
      throw new Error('Enter an amount in sats greater than zero.')
    }
    const addressString = address.toString()
    let recipient
    try {
      recipient = Recipient.from_address(address, Amount.from_sat(BigInt(amountSats)))
    } catch {
      throw new Error('Enter a valid recipient address and amount.')
    }
    return {
      address: addressString,
      amountSats,
      recipient,
      scriptHex: recipient.script_pubkey.to_hex_string(),
    }
  })
}

function parseSelectedOutpoints(raw) {
  if (raw === undefined || raw === null) return null
  if (!Array.isArray(raw)) throw new Error('Selected coins could not be read.')
  if (raw.length === 0) return null
  const seen = new Set()
  const outpoints = []
  for (const value of raw) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('One of the selected coins is not available.')
    let outpoint
    try {
      outpoint = OutPoint.from_string(value.trim())
    } catch {
      throw new Error('One of the selected coins is not available.')
    }
    const key = outpoint.toString()
    if (seen.has(key)) continue
    seen.add(key)
    outpoints.push(outpoint)
  }
  return outpoints
}

function safeBuildError(err) {
  const message = String(err?.message ?? '')
  if (/InsufficientFunds|insufficient funds|not enough/i.test(message)) {
    return 'Not enough spendable coins to cover the amount and fee.'
  }
  if (/dust/i.test(message)) return 'One of the outputs is below the dust limit.'
  return 'Could not build that transaction. Check the recipients, amount, selected coins and fee rate.'
}

/**
 * Build an unsigned PSBT with BDK from the watch-only wallet's synced UTXOs.
 * Returns review metadata plus the updated changeset (fresh change reservation).
 */
export function buildSendPsbt({
  descriptor,
  changeDescriptor,
  network = 'bitcoin',
  changesetJson = null,
  recipients: rawRecipients,
  selectedOutpoints = null,
  feeRateSatVb,
  allowMainnetSend = false,
} = {}) {
  const net = assertNetwork(network)
  assertMainnetSendAllowed(net, { allowMainnetSend })
  const rate = parseFeeRate(feeRateSatVb)
  const pair = resolveDescriptors({ descriptor, changeDescriptor, network: net })
  const recipients = parseRecipients(rawRecipients, net)
  const selected = parseSelectedOutpoints(selectedOutpoints)

  const wallet = openWallet({ pair, changesetJson })
  let psbt = null
  try {
    const changeInfo = wallet.reveal_next_address('internal')
    let reservedChangeAddress = null
    let changeScript = null
    try {
      reservedChangeAddress = changeInfo.address.toString()
      changeScript = changeInfo.address.script_pubkey
    } finally {
      changeInfo?.free?.()
    }
    let builder = wallet.build_tx()
    for (const r of recipients) builder = builder.add_recipient(r.recipient)
    builder = builder.fee_rate(new FeeRate(BigInt(rate)))
    builder = builder.drain_to(changeScript)
    if (selected) {
      const outpoints = []
      for (const outpoint of selected) {
        const probe = OutPoint.from_string(outpoint.toString())
        if (!wallet.get_utxo(probe)) throw new Error('One of the selected coins is not available.')
        outpoints.push(outpoint)
      }
      builder = builder.add_utxos(outpoints)
      builder = builder.only_spend_from()
    }
    try {
      psbt = builder.finish()
    } catch (err) {
      throw new Error(safeBuildError(err))
    }

    const unsigned = psbt.unsigned_tx
    const localByOutpoint = new Map(wallet.list_unspent().map((u) => [u.outpoint.toString(), u]))
    const inputs = unsigned.input.map((inp) => {
      const op = inp.previous_output
      const outpoint = op.toString()
      const local = localByOutpoint.get(outpoint)
      let address = null
      let keychain = null
      let index = null
      let valueSats = 0
      if (local) {
        valueSats = Number(local.txout.value.to_sat())
        keychain = local.keychain
        index = local.derivation_index
        try {
          address = wallet.peek_address(local.keychain, local.derivation_index).address.toString()
        } catch {
          address = null
        }
      }
      return {
        outpoint,
        txid: op.txid.toString(),
        vout: op.vout,
        valueSats,
        address,
        keychain,
        index,
      }
    })

    const recipientByScript = new Map(recipients.map((r) => [r.scriptHex, r.address]))
    const outputs = unsigned.output.map((out, vout) => {
      const scriptPubKeyHex = out.script_pubkey.to_hex_string()
      let derived = null
      try {
        derived = wallet.derivation_of_spk(out.script_pubkey)
      } catch {
        derived = null
      }
      const keychain = derived ? (derived[0] ?? derived.keychain ?? null) : null
      const index = derived ? (derived[1] ?? derived.index ?? null) : null
      let address = recipientByScript.get(scriptPubKeyHex) ?? null
      if (!address && keychain === 'internal') address = reservedChangeAddress
      if (!address) {
        try {
          address = Address.from_script(out.script_pubkey, net).toString()
        } catch {
          address = null
        }
      }
      return {
        vout,
        address,
        amountSats: Number(out.value.to_sat()),
        scriptPubKeyHex,
        role: keychain === 'internal' ? 'change' : 'recipient',
        keychain,
        index,
      }
    })

    const inputSum = inputs.reduce((sum, item) => sum + item.valueSats, 0)
    const outputSum = outputs.reduce((sum, item) => sum + item.amountSats, 0)
    const feeSats = inputSum - outputSum
    if (!Number.isSafeInteger(feeSats) || feeSats <= 0) {
      throw new Error('Could not build a transaction with a positive fee.')
    }
    const changeOut = outputs.find((o) => o.role === 'change') ?? null
    const merged = takeMergedChangeset(wallet, changesetJson)
    const txid = unsigned.compute_txid().toString()
    const psbtBase64 = psbt.toString()
    return {
      network: net,
      txid,
      psbtBase64,
      feeSats,
      feeRateSatVb: rate,
      inputs,
      outputs,
      change: changeOut
        ? { vout: changeOut.vout, address: changeOut.address, amountSats: changeOut.amountSats }
        : null,
      changesetJson: merged ? merged.to_json() : changesetJson,
    }
  } finally {
    psbt?.free?.()
    wallet?.free?.()
  }
}


const MAX_PSBT_CHARS = 2_000_000
const SIGNED_MISMATCH_MSG = 'The signed PSBT does not match the reviewed transaction.'
const SIGNED_UNREADABLE_MSG = 'Could not read the signed PSBT.'
const SIGNED_UNSIGNED_MSG = 'The signed PSBT is not fully signed.'
const BROADCAST_BACKEND_MSG =
  'Could not broadcast the transaction through the Bitcoin backend. Check the Esplora URL and try again.'

function parsePsbtText(raw, unreadableMessage) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_PSBT_CHARS) {
    throw new Error(unreadableMessage)
  }
  try {
    return Psbt.from_string(raw.trim())
  } catch {
    throw new Error(unreadableMessage)
  }
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * Internal verification: the signed PSBT must carry exactly the same unsigned
 * transaction as the reviewed build, and BDK must be able to finalize it.
 * Returns the finalized transaction for broadcast plus safe metadata.
 */
function verifySignedPsbtDetailed({
  network = 'bitcoin',
  descriptor,
  changeDescriptor,
  unsignedPsbtBase64,
  signedPsbtBase64,
  allowMainnetSend = false,
} = {}) {
  const net = assertNetwork(network)
  assertMainnetSendAllowed(net, { allowMainnetSend })
  const pair = resolveDescriptors({ descriptor, changeDescriptor, network: net })
  let wallet = null
  let unsignedPsbt = null
  let signedPsbt = null
  let tx = null
  try {
    wallet = openWallet({ pair, changesetJson: null })
    unsignedPsbt = parsePsbtText(unsignedPsbtBase64, 'Could not read the expected unsigned PSBT.')
    signedPsbt = parsePsbtText(signedPsbtBase64, SIGNED_UNREADABLE_MSG)

    let sameUnsignedTx = false
    try {
      const expectedBytes = unsignedPsbt.unsigned_tx.to_bytes()
      const signedBytes = signedPsbt.unsigned_tx.to_bytes()
      sameUnsignedTx = bytesEqual(expectedBytes, signedBytes)
      expectedBytes.fill(0)
      signedBytes.fill(0)
    } catch {
      sameUnsignedTx = false
    }
    if (!sameUnsignedTx) throw new Error(SIGNED_MISMATCH_MSG)

    let expectedTxid
    try {
      expectedTxid = unsignedPsbt.unsigned_tx.compute_txid().toString()
    } catch {
      throw new Error('Could not read the expected unsigned PSBT.')
    }

    let fullySigned = false
    try {
      const signOptions = new SignOptions()
      signOptions.try_finalize = false
      fullySigned = wallet.finalize_psbt(signedPsbt, signOptions) === true
    } catch {
      fullySigned = false
    }
    if (!fullySigned) throw new Error(SIGNED_UNSIGNED_MSG)

    let feeSats = null
    try {
      const feeAmount = signedPsbt.fee_amount()
      if (feeAmount) {
        feeSats = Number(feeAmount.to_sat())
        feeAmount.free?.()
      }
    } catch {
      feeSats = null
    }

    try {
      tx = signedPsbt.extract_tx()
      signedPsbt = null
    } catch {
      throw new Error(SIGNED_UNSIGNED_MSG)
    }
    let txid
    try {
      txid = tx.compute_txid().toString()
    } catch {
      throw new Error(SIGNED_UNREADABLE_MSG)
    }
    if (txid !== expectedTxid) throw new Error(SIGNED_MISMATCH_MSG)
    return { tx, result: { txid, feeSats, network: net } }
  } catch (err) {
    tx?.free?.()
    throw err
  } finally {
    wallet?.free?.()
    unsignedPsbt?.free?.()
    signedPsbt?.free?.()
  }
}

/** Verify an imported signed PSBT against the reviewed unsigned PSBT using BDK. Never broadcasts. */
export function verifySignedPsbt(options = {}) {
  const detailed = verifySignedPsbtDetailed(options)
  detailed.tx?.free?.()
  return detailed.result
}

/**
 * Verify and broadcast a signed PSBT through the configured Esplora backend.
 * Explicit confirmation is required before any network call; mainnet remains
 * gated by allowMainnetSend.
 */
export async function broadcastSignedPsbt({
  network = 'bitcoin',
  descriptor,
  changeDescriptor,
  unsignedPsbtBase64,
  signedPsbtBase64,
  backendUrl,
  allowMainnetSend = false,
  confirm = false,
} = {}) {
  if (confirm !== true) {
    throw new Error('Confirm broadcast before sending this transaction.')
  }
  if (!backendUrl) throw new Error(NOT_CONFIGURED_MSG)
  const baseUrl = normalizeEsploraUrl(backendUrl)
  if (!baseUrl) throw new Error(NOT_CONFIGURED_MSG)

  const detailed = verifySignedPsbtDetailed({
    network,
    descriptor,
    changeDescriptor,
    unsignedPsbtBase64,
    signedPsbtBase64,
    allowMainnetSend,
  })
  const { tx, result } = detailed
  let client = null
  try {
    client = new EsploraClient(baseUrl, 1)
    try {
      await client.broadcast(tx)
    } catch {
      throw new Error(BROADCAST_BACKEND_MSG)
    }
    return result
  } finally {
    tx?.free?.()
    client?.free?.()
  }
}
