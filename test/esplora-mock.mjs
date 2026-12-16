/**
 * Local mock Esplora server for tests. Listens on 127.0.0.1 only, no network.
 * Accepts only scriptPubKey hex values produced by test vectors and serves
 * canned funding transactions shaped like Esplora REST responses.
 */
import http from 'node:http'
import { createHash } from 'node:crypto'

const sha256 = (buf) => createHash('sha256').update(buf).digest()

export const MAINNET_GENESIS = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f'

function blockHash(height) {
  if (height === 0) return MAINNET_GENESIS
  return sha256(`mock-block-${height}`).toString('hex')
}

function varint(n) {
  if (n < 0xfd) return Buffer.from([n])
  const b = Buffer.alloc(3)
  b.writeUInt8(0xfd, 0)
  b.writeUInt16LE(n, 1)
  return b
}

function u32(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

function u64(n) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n))
  return b
}

let txCounter = 0

/** Build a minimal valid legacy funding transaction paying `values` (sats) to one script. */
export function makeFundingTx({ scriptPubKeyHex, valueSats, values, height, blockHash: bh, blockTime = 1_700_000_000 }) {
  const outputs = Array.isArray(values) ? values : [valueSats]
  const spk = Buffer.from(scriptPubKeyHex, 'hex')
  txCounter += 1
  const prevTxid = sha256(`mock-prev-${txCounter}`)
  const parts = [u32(2), Buffer.from([1]), prevTxid, u32(0), Buffer.from([0]), u32(0xffffffff), varint(outputs.length)]
  for (const value of outputs) parts.push(u64(value), varint(spk.length), spk)
  parts.push(u32(0))
  const raw = Buffer.concat(parts)
  const txid = Buffer.from(sha256(sha256(raw))).reverse().toString('hex')
  const blockHash = bh ?? blockHash(height)
  const tx = {
    txid,
    version: 2,
    locktime: 0,
    vin: [
      {
        txid: Buffer.from(prevTxid).reverse().toString('hex'),
        vout: 0,
        prevout: null,
        scriptsig: '',
        scriptsig_asm: '',
        witness: [],
        is_coinbase: false,
        sequence: 0xffffffff,
        inner_redeemscript_asm: '',
        inner_witnessscript_asm: '',
      },
    ],
    vout: outputs.map((value) => ({
      scriptpubkey: scriptPubKeyHex,
      scriptpubkey_asm: '',
      scriptpubkey_type: 'v0_p2wpkh',
      scriptpubkey_address: '',
      value,
    })),
    size: raw.length,
    weight: raw.length * 4,
    sigops: 0,
    fee: 0,
    status: height != null ? { confirmed: true, block_height: height, block_hash: blockHash, block_time: blockTime } : { confirmed: false },
  }
  return { txid, tx, raw, scriptHash: sha256(spk).toString('hex') }
}

export async function startMockEsplora() {
  const blocks = new Map()
  const txsByScriptHash = new Map()
  const requests = []
  let tipHeight = 0
  let blockTime = 1_700_000_000
  let failAll = false

  function addBlock(height) {
    const prev = blocks.get(height - 1)?.id ?? blockHash(height - 1)
    const summary = {
      id: blockHash(height),
      height,
      version: 1,
      timestamp: (blockTime += 600),
      tx_count: 0,
      size: 0,
      weight: 0,
      merkle_root: blockHash(height),
      previousblockhash: prev,
      mediantime: blockTime,
      nonce: 0,
      bits: 0,
      difficulty: 1,
    }
    blocks.set(height, summary)
    if (height > tipHeight) tipHeight = height
    return summary
  }
  blocks.set(0, {
    id: MAINNET_GENESIS,
    height: 0,
    version: 1,
    timestamp: 1_231_006_505,
    tx_count: 1,
    size: 0,
    weight: 0,
    merkle_root: MAINNET_GENESIS,
    previousblockhash: '0'.repeat(64),
    mediantime: 1_231_006_505,
    nonce: 0,
    bits: 0,
    difficulty: 1,
  })
  addBlock(1)

  function addTx({ scriptPubKeyHex, valueSats, values, height = tipHeight }) {
    const block = addBlock(height)
    const built = makeFundingTx({
      scriptPubKeyHex,
      valueSats,
      values,
      height,
      blockHash: block.id,
      blockTime: block.timestamp,
    })
    const list = txsByScriptHash.get(built.scriptHash) ?? []
    list.push(built.tx)
    txsByScriptHash.set(built.scriptHash, list)
    return built
  }

  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`)
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type })
      res.end(typeof body === 'string' ? body : JSON.stringify(body))
    }
    if (failAll) return send(503, { error: 'unavailable' })
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/blocks/tip/height') return send(200, String(tipHeight), 'text/plain')
    if (url.pathname === '/blocks') {
      return send(
        200,
        [...blocks.values()].sort((a, b) => b.height - a.height),
      )
    }
    const bh = url.pathname.match(/^\/block-height\/(\d+)$/)
    if (bh) {
      const block = blocks.get(Number(bh[1]))
      return block ? send(200, block.id, 'text/plain') : send(404, '')
    }
    const sh = url.pathname.match(/^\/scripthash\/([0-9a-f]{64})\/txs$/)
    if (sh) return send(200, txsByScriptHash.get(sh[1]) ?? [])
    send(404, '')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    addBlock,
    addTx,
    setFailAll(value) {
      failAll = value
    },
    async close() {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
