/** Types for src/crypto.mjs (plain JS Web Crypto module). Lets TS treat isEnvelope as a real type guard. */
export type Envelope = {
  v: 1
  kdf: string
  iter: number
  salt: string
  iv: string
  ct: string
}
export declare const ENVELOPE_VERSION: number
export declare const PBKDF2_ITERATIONS: number
export declare function isEnvelope(v: unknown): v is Envelope
export declare function randomSalt(): Uint8Array
export declare function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey>
export declare function encryptString(key: CryptoKey, plaintext: string): Promise<{ iv: string; ct: string }>
export declare function decryptString(key: CryptoKey, iv: string, ct: string): Promise<string>
export declare function createEnvelope(
  passphrase: string,
  plaintext: string,
  salt?: Uint8Array,
): Promise<{ envelope: Envelope; key: CryptoKey }>
export declare function openEnvelope(envelope: Envelope, passphrase: string): Promise<{ plaintext: string; key: CryptoKey }>
export declare function encryptWithKey(key: CryptoKey, saltB64: string, plaintext: string): Promise<Envelope>
