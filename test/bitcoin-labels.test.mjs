import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  autoLabelOutputs,
  exportBip329,
  findLabel,
  labelKey,
  normalizeLabelRef,
  parseBip329,
  removeLabel,
  setLabel,
  utxoCoinLabel,
  utxoLabels,
} from '../src/bitcoin-labels.mjs'

const TX_A = 'a'.repeat(64)
const TX_B = 'B'.repeat(64)
const ADDR = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8zeqchgx'

test('parseBip329 imports tx, addr and output lines, normalizes refs and lets later lines win', () => {
  const text = [
    '\uFEFF{"type":"tx","ref":"' + TX_B + '","label":"First"}',
    '',
    '{"type":"addr","ref":"' + ADDR + '","label":"Savings receive"}',
    '{"type":"output","ref":"' + TX_A.toUpperCase() + ':1","label":"Koho withdrawal UTXO"}',
    '{"type":"tx","ref":"' + TX_B.toLowerCase() + '","label":"Updated","origin":"levels"}',
    '   ',
  ].join('\r\n')
  const { labels, errors } = parseBip329(text)
  assert.deepEqual(errors, [])
  assert.equal(labels.length, 3)
  assert.deepEqual(labels[0], { type: 'tx', ref: TX_B.toLowerCase(), label: 'Updated', origin: 'levels' })
  assert.deepEqual(labels[1], { type: 'addr', ref: ADDR, label: 'Savings receive' })
  assert.deepEqual(labels[2], { type: 'output', ref: `${TX_A}:1`, label: 'Koho withdrawal UTXO' })
})

test('parseBip329 reports line-number errors without echoing sensitive label contents', () => {
  const secret = 'secret-label-text-do-not-echo'
  const text = [
    `not json ${secret}`,
    `{"type":"tx","ref":"zz","label":"${secret}"}`,
    `{"type":"addr","ref":"bad address","label":"${secret}"}`,
    `{"type":"output","ref":"${TX_A}:x","label":"${secret}"}`,
    `{"type":"pubkey","ref":"${TX_A}","label":"${secret}"}`,
    `{"type":"tx","ref":"${TX_A}"}`,
    `{"type":"tx","ref":"${TX_A}","label":""}`,
    `{"type":"tx","ref":"${TX_A}","label":"${secret}","origin":5}`,
    `null`,
  ].join('\n')
  const { labels, errors } = parseBip329(text)
  assert.deepEqual(labels, [])
  assert.equal(errors.length, 9)
  assert.deepEqual(errors.map((e) => e.line), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.equal(JSON.stringify(errors).includes(secret), false)
  assert.equal(JSON.stringify(errors).includes(ADDR), false)
})

test('exportBip329 is canonical, round-trips through parseBip329 and preserves optional origin', () => {
  const labels = [
    { type: 'output', ref: `${TX_A}:0`, label: 'Coin' },
    { type: 'addr', ref: ADDR, label: 'Savings' },
    { type: 'tx', ref: TX_B.toLowerCase(), label: 'Transfer', origin: 'levels' },
  ]
  const out = exportBip329(labels)
  const lines = out.trimEnd().split('\n')
  assert.equal(lines.length, 3)
  assert.deepEqual(JSON.parse(lines[0]), { type: 'tx', ref: TX_B.toLowerCase(), label: 'Transfer', origin: 'levels' })
  assert.deepEqual(JSON.parse(lines[1]), { type: 'addr', ref: ADDR, label: 'Savings' })
  assert.deepEqual(JSON.parse(lines[2]), { type: 'output', ref: `${TX_A}:0`, label: 'Coin' })
  assert.ok(out.endsWith('\n'))
  const again = parseBip329(out)
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.labels, JSON.parse(`[${lines.join(',')}]`))
  assert.equal(exportBip329([]), '')
})

test('setLabel and removeLabel are immutable, trim values and ignore malformed existing entries', () => {
  const base = [{ type: 'tx', ref: TX_A, label: 'Old' }, null, { type: 'addr', ref: ADDR, label: 'Addr' }]
  const added = setLabel(base, { type: 'output', ref: `${TX_B}:2`, label: '  Coin label  ' })
  assert.equal(base.length, 3)
  assert.equal(added.length, 3)
  assert.deepEqual(added[2], { type: 'output', ref: `${TX_B.toLowerCase()}:2`, label: 'Coin label' })
  const updated = setLabel(added, { type: 'tx', ref: TX_A.toUpperCase(), label: 'New', origin: ' levels ' })
  assert.equal(updated.filter((l) => l.type === 'tx').length, 1)
  assert.deepEqual(updated.find((l) => l.type === 'tx'), { type: 'tx', ref: TX_A, label: 'New', origin: 'levels' })
  const removed = setLabel(updated, { type: 'tx', ref: TX_A, label: '   ' })
  assert.equal(removed.some((l) => l.type === 'tx'), false)
  assert.equal(removed.length, 2)
  assert.equal(removeLabel(removed, 'addr', ADDR).length, 1)
  assert.throws(() => setLabel([], { type: 'tx', ref: 'bad', label: 'x' }), /Invalid label reference/)
  assert.throws(() => setLabel([], { type: 'wat', ref: TX_A, label: 'x' }), /Unsupported label type/)
})

test('findLabel and UTXO coin lookup prioritize output over address over tx', () => {
  const labels = [
    { type: 'tx', ref: TX_A, label: 'Tx label' },
    { type: 'addr', ref: ADDR, label: 'Address label' },
  ]
  const utxo = { txid: TX_A.toUpperCase(), vout: 1, address: ADDR }
  assert.equal(findLabel(labels, 'tx', TX_A.toUpperCase()), 'Tx label')
  assert.equal(findLabel(labels, 'addr', ADDR), 'Address label')
  assert.equal(findLabel(labels, 'addr', 'bad'), null)
  assert.deepEqual(utxoLabels(labels, utxo), { output: null, address: 'Address label', tx: 'Tx label' })
  assert.equal(utxoCoinLabel(labels, utxo), 'Address label')

  const withCoin = setLabel(labels, { type: 'output', ref: `${TX_A}:1`, label: 'Coin label' })
  assert.deepEqual(utxoLabels(withCoin, utxo), { output: 'Coin label', address: 'Address label', tx: 'Tx label' })
  assert.equal(utxoCoinLabel(withCoin, utxo), 'Coin label')
  assert.equal(utxoCoinLabel(labels, { txid: TX_A, vout: 99, address: null }), 'Tx label')
  assert.equal(utxoCoinLabel([], utxo), null)
  assert.deepEqual(utxoLabels(labels, null), { output: null, address: null, tx: null })
  assert.equal(labelKey('tx', TX_A), `tx\u0000${TX_A}`)
  assert.equal(normalizeLabelRef('output', `${TX_A}:00`), `${TX_A}:0`)
})


test('autoLabelOutputs adds Sent/Change output labels for broadcast outputs without overwriting existing labels', () => {
  const base = [{ type: 'output', ref: `${TX_A}:2`, label: 'Custom recipient' }]
  const outputs = [
    { vout: 0, role: 'recipient' },
    { vout: 1, role: 'change' },
    { vout: 2, role: 'recipient' },
  ]
  const labeled = autoLabelOutputs(base, TX_A.toUpperCase(), outputs)
  assert.equal(base.length, 1)
  assert.equal(labeled.length, 3)
  assert.deepEqual(labeled.find((l) => l.type === 'output' && l.ref === `${TX_A}:0`), {
    type: 'output',
    ref: `${TX_A}:0`,
    label: 'Sent',
  })
  assert.deepEqual(labeled.find((l) => l.type === 'output' && l.ref === `${TX_A}:1`), {
    type: 'output',
    ref: `${TX_A}:1`,
    label: 'Change',
  })
  assert.deepEqual(labeled.find((l) => l.type === 'output' && l.ref === `${TX_A}:2`), {
    type: 'output',
    ref: `${TX_A}:2`,
    label: 'Custom recipient',
  })
  assert.deepEqual(autoLabelOutputs([], 'not-a-txid', outputs), [])
  assert.deepEqual(autoLabelOutputs([], TX_A, [{ vout: -1, role: 'change' }, { vout: 'x' }, null]), [])
})
