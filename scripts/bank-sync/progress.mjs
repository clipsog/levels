/**
 * Progress reporting for a sync run. Providers call report(phase, message); the
 * runner decides where it goes (console, and a per-bank progress file the app polls).
 * Messages never contain balances, amounts, account numbers or credentials.
 */
let reporter = (phase, message) => console.log(`[${phase}] ${message}`)

export function setReporter(fn) {
  reporter = typeof fn === 'function' ? fn : reporter
}

export function report(phase, message = '') {
  try {
    reporter(phase, String(message).slice(0, 300))
  } catch {
    /* progress is best-effort */
  }
}
