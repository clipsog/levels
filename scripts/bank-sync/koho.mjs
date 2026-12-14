/**
 * Compatibility shim: the KOHO adapter now lives in scripts/bank-sync/providers/koho.mjs.
 * Existing imports (tests, scripts) keep working through this re-export.
 */
export * from './providers/koho.mjs'
export { default } from './providers/koho.mjs'
