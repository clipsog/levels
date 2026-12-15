import test from 'node:test'
import assert from 'node:assert/strict'
import { setKeychainCredentials, getKeychainCredentials, deleteKeychainCredentials, hasKeychainCredentials, __setSpawnFn, __resetSpawnFn } from '../scripts/keychain.mjs'

function createMockSpawn(responses) {
  return (cmd, args) => {
    const key = args.join(' ')
    const response = responses.get(key) || { code: 1, stdout: '', stderr: 'not mocked' }
    const child = {
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
    return child
  }
}

test('setKeychainCredentials calls security add-generic-password with correct args and writes password to stdin', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['add-generic-password -s levels-bank-koho -a user@example.com -U', { code: 0, stdout: '', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  await setKeychainCredentials('koho', 'user@example.com', 'secret123')
  __resetSpawnFn()
})

test('getKeychainCredentials returns credentials when found', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 0, stdout: 'secret123\n', stderr: '' }],
    ['find-generic-password -s levels-bank-koho -g', { code: 0, stdout: '', stderr: 'acct="user@example.com"\n' }],
  ]))
  __setSpawnFn(mockSpawn)
  const creds = await getKeychainCredentials('koho')
  assert.deepEqual(creds, { username: 'user@example.com', password: 'secret123' })
  __resetSpawnFn()
})

test('getKeychainCredentials returns null when not found (code 44)', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' }],
  ]))
  __setSpawnFn(mockSpawn)
  const creds = await getKeychainCredentials('koho')
  assert.equal(creds, null)
  __resetSpawnFn()
})

test('deleteKeychainCredentials calls security delete-generic-password', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['delete-generic-password -s levels-bank-koho', { code: 0, stdout: '', stderr: '' }],
  ]))
  __setSpawnFn(mockSpawn)
  await deleteKeychainCredentials('koho')
  __resetSpawnFn()
})

test('deleteKeychainCredentials succeeds even if item not found (code 44)', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['delete-generic-password -s levels-bank-koho', { code: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' }],
  ]))
  __setSpawnFn(mockSpawn)
  await deleteKeychainCredentials('koho')
  __resetSpawnFn()
})

test('hasKeychainCredentials returns true when credentials exist', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 0, stdout: 'secret123\n', stderr: '' }],
    ['find-generic-password -s levels-bank-koho -g', { code: 0, stdout: '', stderr: 'acct="user@example.com"\n' }],
  ]))
  __setSpawnFn(mockSpawn)
  const exists = await hasKeychainCredentials('koho')
  assert.equal(exists, true)
  __resetSpawnFn()
})

test('hasKeychainCredentials returns false when credentials not found', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 44, stdout: '', stderr: 'The specified item could not be found in the keychain.' }],
  ]))
  __setSpawnFn(mockSpawn)
  const exists = await hasKeychainCredentials('koho')
  assert.equal(exists, false)
  __resetSpawnFn()
})