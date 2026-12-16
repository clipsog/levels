import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getPlaidCredentials, setPlaidCredentials, deletePlaidCredentials,
  getPlaidAccessToken, setPlaidAccessToken, deletePlaidAccessToken,
  hasPlaidAccessToken, isPlaidConfigured,
  __setSpawnFn, __resetSpawnFn,
} from '../scripts/bank-sync/keychain-plaid.mjs'

function createMockSpawn(responses, seen = {}) {
  return (cmd, args) => {
    seen.cmd = cmd
    seen.args = [...args]
    seen.stdin = ''
    const key = args.join(' ')
    const response = responses.get(key) || { code: 1, stdout: '', stderr: 'not mocked' }
    const child = {
      stdin: { write: (data) => { seen.stdin += String(data) }, end: () => {}, on: () => {} },
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
    return child
  }
}

test('getPlaidCredentials returns null when not configured', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 44, stdout: '', stderr: 'not found' }],
  ]))
  __setSpawnFn(mockSpawn)
  assert.deepEqual(await getPlaidCredentials(), null)
  __resetSpawnFn()
})

test('getPlaidCredentials returns credentials when configured', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'plaid-client-id\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'plaid-secret\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  const creds = await getPlaidCredentials()
  assert.deepEqual(creds, { clientId: 'plaid-client-id', secret: 'plaid-secret' })
  __resetSpawnFn()
})

test('setPlaidCredentials writes via security -i with password on stdin (never argv)', async () => {
  const seen = {}
  const mockSpawn = createMockSpawn(new Map([
    ['-i add-generic-password -s levels-plaid -a client_id -U -w', { code: 0, stdout: '', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a secret -U -w', { code: 0, stdout: '', stderr: '' }],
  ]), seen)
  __setSpawnFn(mockSpawn)
  await setPlaidCredentials('client-id', 'secret-value')
  __resetSpawnFn()
  assert.equal(seen.cmd, 'security')
  assert.equal(seen.args.includes('client-id'), false)
  assert.equal(seen.args.includes('secret-value'), false)
  // Each addItem writes password twice via stdin; last call is the secret.
  assert.equal(seen.stdin, 'secret-value\nsecret-value\n')
})

test('getPlaidAccessToken / setPlaidAccessToken / deletePlaidAccessToken', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a access_token -w', { code: 0, stdout: 'access-token-sandbox\n', stderr: '' }],
    ['-i add-generic-password -s levels-plaid -a access_token -U -w', { code: 0, stdout: '', stderr: '' }],
    ['delete-generic-password -s levels-plaid -a access_token', { code: 0, stdout: '', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  assert.equal(await getPlaidAccessToken(), 'access-token-sandbox')
  await setPlaidAccessToken('new-token')
  await deletePlaidAccessToken()
  __resetSpawnFn()
})

test('hasPlaidAccessToken true when token present, false when not', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a access_token -w', { code: 0, stdout: 'token\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  assert.equal(await hasPlaidAccessToken(), true)
  __resetSpawnFn()

  const mockSpawn2 = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a access_token -w', { code: 44, stdout: '', stderr: 'not found' }],
  ]))
  __setSpawnFn(mockSpawn2)
  assert.equal(await hasPlaidAccessToken(), false)
  __resetSpawnFn()
})

test('isPlaidConfigured true when both creds present, false otherwise', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 0, stdout: 'cid\n', stderr: '' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  assert.equal(await isPlaidConfigured(), true)
  __resetSpawnFn()

  const mockSpawn2 = createMockSpawn(new Map([
    ['find-generic-password -s levels-plaid -a client_id -w', { code: 44, stdout: '', stderr: 'not found' }],
    ['find-generic-password -s levels-plaid -a secret -w', { code: 0, stdout: 'sec\n', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn2)
  assert.equal(await isPlaidConfigured(), false)
  __resetSpawnFn()
})
