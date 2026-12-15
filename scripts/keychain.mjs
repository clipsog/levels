/**
 * macOS Keychain integration for storing bank login credentials.
 * Uses the `security` CLI (built into macOS) to add/find/delete generic passwords.
 * Service name format: 'levels-bank-<bankId>'
 * Account name: the username/email for the bank login.
 * Never stores credentials in repo, SQLite, JSON, or logs.
 */
import { spawn } from 'node:child_process'

// Allow test injection of spawn function
let spawnFn = spawn
export function __setSpawnFn(fn) { spawnFn = fn }
export function __resetSpawnFn() { spawnFn = spawn }

/**
 * Store credentials in macOS Keychain.
 * @param bankId - Bank identifier (e.g., 'koho', 'td')
 * @param username - Username/email for the bank login
 * @param password - Password for the bank login
 */
export function setKeychainCredentials(bankId, username, password) {
  return new Promise((resolve, reject) => {
    const service = `levels-bank-${bankId}`
    const args = [
      'add-generic-password',
      '-s', service,
      '-a', username,
      '-U', // Update if exists
    ]
    const child = spawnFn('security', args)
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`security add-generic-password failed (code ${code}): ${stderr.trim()}`))
      }
    })
    // Write password to stdin (security -i reads from stdin)
    child.stdin.write(password)
    child.stdin.end()
  })
}

/**
 * Retrieve credentials from macOS Keychain.
 * @param bankId - Bank identifier
 * @returns { username, password } or null if not found
 */
export function getKeychainCredentials(bankId) {
  return new Promise((resolve, reject) => {
    const service = `levels-bank-${bankId}`
    const args = [
      'find-generic-password',
      '-s', service,
      '-w', // Output password only
    ]
    const child = spawnFn('security', args)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => { stdout += data.toString() })
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0) {
        // The username is not directly returned by -w, so we need a second call
        // to get the account name. Use find-generic-password without -w to get both.
        getKeychainAccount(bankId).then((username) => {
          if (username) {
            resolve({ username, password: stdout.trim() })
          } else {
            resolve(null)
          }
        }).catch(reject)
      } else if (code === 44) {
        // Item not found
        resolve(null)
      } else {
        reject(new Error(`security find-generic-password failed (code ${code}): ${stderr.trim()}`))
      }
    })
  })
}

/**
 * Get the account name (username) from Keychain for a service.
 */
function getKeychainAccount(bankId) {
  return new Promise((resolve, reject) => {
    const service = `levels-bank-${bankId}`
    const args = [
      'find-generic-password',
      '-s', service,
      '-g', // Output all attributes including account
    ]
    const child = spawnFn('security', args)
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0) {
        // Parse output for "acct" attribute
        const match = stderr.match(/acct="([^"]+)"/)
        resolve(match ? match[1] : null)
      } else if (code === 44) {
        resolve(null)
      } else {
        reject(new Error(`security find-generic-password -g failed (code ${code}): ${stderr.trim()}`))
      }
    })
  })
}

/**
 * Delete credentials from macOS Keychain.
 * @param bankId - Bank identifier
 */
export function deleteKeychainCredentials(bankId) {
  return new Promise((resolve, reject) => {
    const service = `levels-bank-${bankId}`
    const args = [
      'delete-generic-password',
      '-s', service,
    ]
    const child = spawnFn('security', args)
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += data.toString() })
    child.on('close', (code) => {
      if (code === 0 || code === 44) {
        // 44 = item not found, treat as success
        resolve()
      } else {
        reject(new Error(`security delete-generic-password failed (code ${code}): ${stderr.trim()}`))
      }
    })
  })
}

/**
 * Check if credentials exist in Keychain for a bank.
 */
export function hasKeychainCredentials(bankId) {
  return getKeychainCredentials(bankId).then((creds) => !!creds)
}