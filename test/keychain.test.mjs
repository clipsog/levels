import test from 'node:test'
import assert from 'node:assert/strict'
import { setKeychainCredentials, getKeychainCredentials, deleteKeychainCredentials, hasKeychainCredentials, __setSpawnFn, __resetSpawnFn } from '../scripts/keychain.mjs'

function createMockSpawn(responses, seen = {}) {
  return (cmd, args) => {
    seen.cmd = cmd
    seen.args = [...args]
    seen.stdin = ''
    const key = args.join(' ')
    const response = responses.get(key) || { code: 1, stdout: '', stderr: 'not mocked' }
    const child = {
      stdin: {
        write: (data) => { seen.stdin += String(data) },
        end: () => {},
        on: () => {},
      },
      stdout: { on: (event, cb) => { if (event === 'data') cb(response.stdout) } },
      stderr: { on: (event, cb) => { if (event === 'data') cb(response.stderr) } },
      on: (event, cb) => { if (event === 'close') cb(response.code) },
    }
    return child
  }
}

test('setKeychainCredentials uses security -i and feeds the password via stdin, never argv', async () => {
  const seen = {}
  const mockSpawn = createMockSpawn(new Map([
    ['-i add-generic-password -s levels-bank-koho -a user@example.com -U -w', { code: 0, stdout: '', stderr: '' }],
  ]), seen)
  __setSpawnFn(mockSpawn)
  await setKeychainCredentials('koho', 'user@example.com', 'secret123')
  __resetSpawnFn()
  assert.equal(seen.cmd, 'security')
  assert.deepEqual(seen.args, ['-i', 'add-generic-password', '-s', 'levels-bank-koho', '-a', 'user@example.com', '-U', '-w'])
  assert.equal(seen.args.includes('secret123'), false)
  // Prompt mode asks for the password twice.
  assert.equal(seen.stdin, 'secret123\nsecret123\n')
})

test('getKeychainCredentials returns credentials when found', async () => {
  const mockSpawn = createMockSpawn(new Map([
    ['find-generic-password -s levels-bank-koho -w', { code: 0, stdout: 'secret123\n', stderr: '' }],
    ['find-generic-password -s levels-bank-koho', { code: 0, stdout: '    "acct"<blob>="user@example.com"\n    "svce"<blob>="levels-bank-koho"\n', stderr: '' }],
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
    ['find-generic-password -s levels-bank-koho', { code: 0, stdout: '    "acct"<blob>="user@example.com"\n    "svce"<blob>="levels-bank-koho"\n', stderr: '' }],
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