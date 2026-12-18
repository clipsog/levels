import { emptyState, isLegacy, isState, migrateLegacy, normalize, type State } from './state'
import { today, money, uid } from './format'
import { loadLinked } from './linked'
import { createEnvelope, encryptWithKey, isEnvelope, openEnvelope, type Envelope } from './crypto.mjs'

let state: State = emptyState()
let renderer: () => void = () => {}
let saveTimer = 0
export let saveStatus: 'saved' | 'saving' | 'offline' = 'saved'

export type VaultStatus = 'locked' | 'setup' | 'plaintext' | 'unlocked'
export let vaultStatus: VaultStatus = 'locked'
let vaultError = ''
export function vaultMessage(): string {
  return vaultError
}
export function setVaultError(msg: string): void {
  vaultError = msg
  renderer()
}

let key: CryptoKey | null = null
let saltB64: string | null = null
let pendingEnvelope: Envelope | null = null

/* ---------- Privacy mode (mask monetary values) ---------- */
const PRIVACY_STORAGE_KEY = 'levels_privacy_mode'
let privacyEnabled = false

export function privacyMode(): boolean {
  return privacyEnabled
}

export function setPrivacyMode(enabled: boolean): void {
  privacyEnabled = enabled
  try {
    localStorage.setItem(PRIVACY_STORAGE_KEY, String(!!enabled))
  } catch {
    /* localStorage unavailable — state resets on reload */
  }
  renderer()
}

export function loadPrivacyMode(): void {
  try {
    privacyEnabled = localStorage.getItem(PRIVACY_STORAGE_KEY) === 'true'
  } catch {
    privacyEnabled = false
  }
}

/** Format a monetary value, masking it when privacy mode is enabled.
 * Useful for legacy template-string views that cannot render <MaskedValue>. */
export function maskedMoney(n: number, whole = false): string {
  if (privacyEnabled) return '••••'
  return money(n, whole)
}



export function s(): State {
  return state
}
export function onRender(fn: () => void): void {
  renderer = fn
}
export function rerender(): void {
  renderer()
}

function clearPlaintextLocalStorage(): void {
  try {
    localStorage.removeItem('levels-v4')
    localStorage.removeItem('levels-simple-v1')
  } catch {
    /* browser only */
  }
}

async function saveEnvelope(envelope: Envelope): Promise<boolean> {
  try {
    const res = await fetch('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state: envelope }),
    })
    saveStatus = res.ok ? 'saved' : 'offline'
    return res.ok
  } catch {
    saveStatus = 'offline'
    return false
  }
}

export async function unlock(passphrase: string): Promise<boolean> {
  if (!pendingEnvelope) {
    vaultError = 'Nothing to unlock.'
    renderer()
    return false
  }
  try {
    const { plaintext, key: k } = await openEnvelope(pendingEnvelope, passphrase)
    const parsed: unknown = JSON.parse(plaintext)
    if (!isState(parsed)) throw new Error('Decrypted data is not a Levels state document.')
    key = k
    saltB64 = pendingEnvelope.salt
    state = normalize(parsed)
    vaultStatus = 'unlocked'
    vaultError = ''
    clearPlaintextLocalStorage()
    renderer()
    return true
  } catch {
    vaultError = 'Wrong passphrase — try again.'
    renderer()
    return false
  }
}

export async function setupEncryption(passphrase: string, confirm: string): Promise<boolean> {
  if (passphrase.length < 8) {
    vaultError = 'Use at least 8 characters for your passphrase.'
    renderer()
    return false
  }
  if (passphrase !== confirm) {
    vaultError = 'The two passphrases do not match.'
    renderer()
    return false
  }
  try {
    const { envelope, key: k } = await createEnvelope(passphrase, JSON.stringify(state))
    const ok = await saveEnvelope(envelope)
    if (!ok) {
      vaultError = 'Could not save the encrypted data. Is the Levels server running?'
      renderer()
      return false
    }
    key = k
    saltB64 = envelope.salt
    pendingEnvelope = envelope
    vaultStatus = 'unlocked'
    vaultError = ''
    clearPlaintextLocalStorage()
    renderer()
    return true
  } catch {
    vaultError = 'Encryption failed. Try again.'
    renderer()
    return false
  }
}

export async function restoreFromBackup(fileText: string, passphrase: string): Promise<boolean> {
  let parsed: unknown
  try {
    parsed = JSON.parse(fileText)
  } catch {
    vaultError = 'That file is not valid JSON.'
    renderer()
    return false
  }
  if (!isEnvelope(parsed)) {
    vaultError = 'That file is not an encrypted Levels backup.'
    renderer()
    return false
  }
  const env: Envelope = parsed as Envelope
  try {
    const { plaintext, key: k } = await openEnvelope(env, passphrase)
    const doc: unknown = JSON.parse(plaintext)
    if (!isState(doc)) throw new Error('Decrypted data is not a Levels state document.')
    const ok = await saveEnvelope(env)
    if (!ok) {
      vaultError = 'Could not save the restored data. Is the server running?'
      renderer()
      return false
    }
    key = k
    saltB64 = env.salt
    pendingEnvelope = env
    state = normalize(doc)
    vaultStatus = 'unlocked'
    vaultError = ''
    clearPlaintextLocalStorage()
    renderer()
    return true
  } catch {
    vaultError = 'Wrong passphrase, or that backup is damaged.'
    renderer()
    return false
  }
}

export function lock(): void {
  key = null
  saltB64 = null
  state = emptyState()
  vaultStatus = pendingEnvelope ? 'locked' : 'setup'
  vaultError = ''
  renderer()
}

/** Wipe the server state file (loopback only) so you can start empty after a forgotten passphrase. */
export async function deleteAllData(): Promise<boolean> {
  try {
    const res = await fetch('/api/state', { method: 'DELETE' })
    if (!res.ok) return false
  } catch {
    return false
  }
  key = null
  saltB64 = null
  pendingEnvelope = null
  state = emptyState()
  vaultStatus = 'setup'
  vaultError = ''
  renderer()
  return true
}

export async function downloadEncryptedBackup(): Promise<void> {
  const res = await fetch('/api/state')
  if (!res.ok) return
  const data = (await res.json()) as { state?: unknown }
  if (!data?.state) return
  const blob = new Blob([JSON.stringify(data.state, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `levels-encrypted-backup-${today()}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

function persist(): void {
  if (vaultStatus !== 'unlocked' || !key || !saltB64) return
  window.clearTimeout(saveTimer)
  saveStatus = 'saving'
  saveTimer = window.setTimeout(async () => {
    try {
      const envelope = await encryptWithKey(key as CryptoKey, saltB64 as string, JSON.stringify(state))
      pendingEnvelope = envelope
      const res = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: envelope }),
      })
      saveStatus = res.ok ? 'saved' : 'offline'
    } catch {
      saveStatus = 'offline'
    }
    document.querySelector('[data-save-status]')?.setAttribute('data-save-status', saveStatus)
  }, 300)
}

/** Save and redraw. Call after every change to the data. */
export function commit(): void {
  persist()
  renderer()
}

export async function load(): Promise<void> {
  let browserCopy: unknown = null
  try {
    browserCopy = JSON.parse(localStorage.getItem('levels-v4') ?? 'null')
  } catch {
    browserCopy = null
  }
  clearPlaintextLocalStorage()
  loadPrivacyMode()
  await Promise.all([loadState(), loadLinked()])
  async function loadState(): Promise<void> {
    let remote: unknown = undefined
    try {
      const res = await fetch('/api/state')
      if (res.ok) remote = ((await res.json()) as { state?: unknown }).state
    } catch {
      saveStatus = 'offline'
    }
    if (isEnvelope(remote)) {
      pendingEnvelope = remote
      state = emptyState()
      vaultStatus = 'locked'
      return
    }
    if (isState(remote)) {
      state = normalize(remote)
      vaultStatus = 'plaintext'
      return
    }
    if (isLegacy(remote)) {
      state = migrateLegacy(remote, today(), uid)
      vaultStatus = 'plaintext'
      return
    }
    if (isState(browserCopy)) {
      state = normalize(browserCopy)
      vaultStatus = 'plaintext'
      return
    }
    if (isLegacy(browserCopy)) {
      state = migrateLegacy(browserCopy, today(), uid)
      vaultStatus = 'plaintext'
      return
    }
    state = emptyState()
    vaultStatus = 'setup'
  }
}
