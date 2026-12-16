/**
 * macOS Keychain helpers for Plaid credentials.
 * Service: 'levels-plaid'. Account names: 'client_id', 'secret', 'access_token'.
 * Uses the `security` CLI. Never stores credentials in repo, .env, SQLite, JSON, or logs.
 */
import { spawn } from 'node:child_process'

let spawnFn = spawn
export function __setSpawnFn(fn) { spawnFn = fn }
export function __resetSpawnFn() { spawnFn = spawn }

const SERVICE = 'levels-plaid'

/** Add or update a generic password item (password fed via stdin, never argv). */
function addItem(account, password) {
  return new Promise((resolve, reject) => {
    const child = spawnFn('security', ['-i', 'add-generic-password', '-s', SERVICE, '-a', account, '-U', '-w'])
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) { resolve() }
      else { reject(new Error(`security add-generic-password failed (code ${code}): ${stderr.trim()}`)) }
    })
    child.stdin.write(`${password}\n${password}\n`)
    child.stdin.end()
  })
}

/** Read a generic password item by account name. Returns the password or null. */
function findItem(account) {
  return new Promise((resolve, reject) => {
    const child = spawnFn('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'])
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => { stdout += data.toString() })
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0) { resolve(stdout.trim() || null) }
      else if (code === 44) { resolve(null) }
      else { reject(new Error(`security find-generic-password failed (code ${code}): ${stderr.trim()}`)) }
    })
  })
}

/** Delete a generic password item by account name. */
function delItem(account) {
  return new Promise((resolve, reject) => {
    const child = spawnFn('security', ['delete-generic-password', '-s', SERVICE, '-a', account])
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0 || code === 44) { resolve() }
      else { reject(new Error(`security delete-generic-password failed (code ${code}): ${stderr.trim()}`)) }
    })
  })
}

export function getPlaidClientId() { return findItem('client_id') }
export function getPlaidSecret() { return findItem('secret') }
export function setPlaidClientId(clientId) { return addItem('client_id', clientId) }
export function setPlaidSecret(secret) { return addItem('secret', secret) }

export async function getPlaidCredentials() {
  const [clientId, secret] = await Promise.all([getPlaidClientId(), getPlaidSecret()])
  if (!clientId || !secret) return null
  return { clientId, secret }
}

export async function setPlaidCredentials(clientId, secret) {
  await setPlaidClientId(clientId)
  await setPlaidSecret(secret)
}

export async function deletePlaidCredentials() {
  await delItem('client_id')
  await delItem('secret')
}

export function getPlaidAccessToken() { return findItem('access_token') }
export function setPlaidAccessToken(token) { return addItem('access_token', token) }
export function deletePlaidAccessToken() { return delItem('access_token') }

export async function hasPlaidAccessToken() {
  const token = await getPlaidAccessToken()
  return !!token
}

export async function isPlaidConfigured() {
  const creds = await getPlaidCredentials()
  return !!creds
}
