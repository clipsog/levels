import test from 'node:test'
import assert from 'node:assert/strict'
import { createEnvelope, encryptWithKey, isEnvelope, openEnvelope, PBKDF2_ITERATIONS } from '../src/crypto.mjs'

const PLAINTEXT = JSON.stringify({ version: 4, accounts: [{ id: 'a1', name: 'Chequing', balance: 123.45 }], cashflow: [] })

test('envelope round-trip returns the original plaintext', async () => {
  const { envelope, key } = await createEnvelope('correct horse battery staple', PLAINTEXT)
  assert.equal(isEnvelope(envelope), true)
  assert.equal(envelope.v, 1)
  assert.equal(envelope.iter, 600000)
  assert.equal(PBKDF2_ITERATIONS, 600000)
  const { plaintext } = await openEnvelope(envelope, 'correct horse battery staple')
  assert.equal(plaintext, PLAINTEXT)
  assert.equal(typeof key, 'object')
})

test('wrong passphrase fails', async () => {
  const { envelope } = await createEnvelope('correct horse battery staple', PLAINTEXT)
  await assert.rejects(() => openEnvelope(envelope, 'wrong passphrase'))
})

test('tampered ciphertext fails', async () => {
  const { envelope } = await createEnvelope('correct horse battery staple', PLAINTEXT)
  const bad = { ...envelope, ct: envelope.ct.slice(0, -4) + 'AAAA' }
  await assert.rejects(() => openEnvelope(bad, 'correct horse battery staple'))
})

test('tampered IV fails', async () => {
  const { envelope } = await createEnvelope('correct horse battery staple', PLAINTEXT)
  const bad = { ...envelope, iv: envelope.iv.slice(0, -4) + 'AAAA' }
  await assert.rejects(() => openEnvelope(bad, 'correct horse battery staple'))
})

test('two encryptions of the same plaintext differ (random IV)', async () => {
  const a = await createEnvelope('correct horse battery staple', PLAINTEXT)
  const b = await createEnvelope('correct horse battery staple', PLAINTEXT)
  assert.notEqual(a.envelope.iv, b.envelope.iv)
  assert.notEqual(a.envelope.ct, b.envelope.ct)
})

test('re-encrypting with the in-memory key uses the same salt and decrypts', async () => {
  const { envelope, key } = await createEnvelope('correct horse battery staple', PLAINTEXT)
  const again = await encryptWithKey(key, envelope.salt, PLAINTEXT)
  assert.equal(isEnvelope(again), true)
  assert.equal(again.salt, envelope.salt)
  const { plaintext } = await openEnvelope(again, 'correct horse battery staple')
  assert.equal(plaintext, PLAINTEXT)
})

test('isEnvelope rejects plaintext state and other objects', () => {
  assert.equal(isEnvelope({ version: 4, accounts: [] }), false)
  assert.equal(isEnvelope(null), false)
  assert.equal(isEnvelope('x'), false)
  assert.equal(isEnvelope({ v: 1, salt: 'a', iv: 'b' }), false)
})
