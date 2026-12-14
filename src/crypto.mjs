/**
 * Browser + Node crypto for Levels. Plain JS (no TS) so node:test can
 * import it directly and the browser can import it via Vite.
 * Uses globalThis.crypto (Web Crypto API) in both places.
 * Envelope v1: AES-256-GCM, key from PBKDF2-SHA256, 600,000 iterations.
 */
export const ENVELOPE_VERSION = 1
export const PBKDF2_ITERATIONS = 600000

function bytesToB64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64')
  let bin = ''
  bytes.forEach((b) => {
    bin += String.fromCharCode(b)
  })
  return btoa(bin)
}

function b64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'))
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export function isEnvelope(v) {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    v.v === 1 &&
    typeof v.salt === 'string' &&
    typeof v.iv === 'string' &&
    typeof v.ct === 'string'
  )
}

export function randomSalt() {
  return globalThis.crypto.getRandomValues(new Uint8Array(16))
}

export async function deriveKey(passphrase, saltBytes) {
  const enc = new TextEncoder()
  const base = await globalThis.crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptString(key, plaintext) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ct = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext))
  return { iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) }
}

export async function decryptString(key, ivB64, ctB64) {
  const pt = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(ivB64) },
    key,
    b64ToBytes(ctB64),
  )
  return new TextDecoder().decode(pt)
}

/** Encrypt with a fresh salt; returns the envelope and the derived key. */
export async function createEnvelope(passphrase, plaintext, saltBytes) {
  const salt = saltBytes ?? randomSalt()
  const key = await deriveKey(passphrase, salt)
  const { iv, ct } = await encryptString(key, plaintext)
  return { envelope: { v: 1, kdf: 'PBKDF2-SHA256', iter: PBKDF2_ITERATIONS, salt: bytesToB64(salt), iv, ct }, key }
}

/** Decrypt an envelope with a passphrase; throws on a wrong passphrase or tampering. */
export async function openEnvelope(envelope, passphrase) {
  if (!isEnvelope(envelope)) throw new Error('Not an encrypted envelope')
  if (envelope.iter < 600000) throw new Error('Envelope uses too few KDF iterations')
  const key = await deriveKey(passphrase, b64ToBytes(envelope.salt))
  const plaintext = await decryptString(key, envelope.iv, envelope.ct)
  return { plaintext, key }
}

/** Re-encrypt with the in-memory key and the vault's stored salt (new random IV each save). */
export async function encryptWithKey(key, saltB64, plaintext) {
  const { iv, ct } = await encryptString(key, plaintext)
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: PBKDF2_ITERATIONS, salt: saltB64, iv, ct }
}
