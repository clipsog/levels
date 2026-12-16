/**
 * macOS Keychain helpers for Plaid credentials.
 * Service: 'levels-plaid'. Account names: 'client_id', 'secret', 'access_token[:item_id]', 'access_token:index'.
 * Uses the `security` CLI. Never stores credentials in repo, .env, SQLite, JSON, or logs.
 *
 * Multi-item support: one access token per Plaid item_id, stored under
 * 'access_token:<item_id>'. An index item 'access_token:index' holds a JSON array
 * of item_ids. Backward compatible: the legacy 'access_token' account (single
 * item) is still read if no multi-item index exists.
 */
import { spawn } from 'node:child_process'

let spawnFn = spawn
export function __setSpawnFn(fn) { spawnFn = fn }
export function __resetSpawnFn() { spawnFn = spawn }

const SERVICE = 'levels-plaid'
const INDEX_ACCOUNT = 'access_token:index'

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

/** Read all stored item_ids from the index. Returns [] if none. */
export async function getPlaidItemIds() {
  const raw = await findItem(INDEX_ACCOUNT)
  if (!raw) return []
  try {
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter(Boolean).map(String) : []
  } catch {
    return []
  }
}

/** Persist the item_id index as JSON. */
async function setPlaidItemIds(itemIds) {
  return addItem(INDEX_ACCOUNT, JSON.stringify(itemIds))
}

/** Token account name for an item_id. */
function tokenAccount(itemId) { return `access_token:${itemId}` }

/** Get a single access token for an item_id. */
export function getPlaidAccessToken(itemId) {
  if (itemId) return findItem(tokenAccount(itemId))
  // Backward compat: legacy single token
  return findItem('access_token')
}

/** Store an access token for an item_id and update the index. */
export async function setPlaidAccessToken(token, itemId) {
  if (itemId) {
    await addItem(tokenAccount(itemId), token)
    const ids = await getPlaidItemIds()
    if (!ids.includes(itemId)) {
      await setPlaidItemIds([...ids, itemId])
    }
  } else {
    await addItem('access_token', token)
  }
}

/** Delete the access token for an item_id and update the index. */
export async function deletePlaidAccessToken(itemId) {
  if (itemId) {
    await delItem(tokenAccount(itemId))
    const ids = await getPlaidItemIds()
    await setPlaidItemIds(ids.filter((i) => i !== itemId))
  } else {
    await delItem('access_token')
  }
}

export async function hasPlaidAccessToken() {
  const ids = await getPlaidItemIds()
  if (ids.length > 0) return true
  const token = await getPlaidAccessToken()
  return !!token
}

export async function isPlaidConfigured() {
  const creds = await getPlaidCredentials()
  return !!creds
}

export { tokenAccount }
