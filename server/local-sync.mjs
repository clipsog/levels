/**
 * Local bank sync trigger: POST /api/bank-sync/run starts the Playwright runner
 * (scripts/bank-sync/run.mjs) as a detached child process; GET /api/bank-sync/run
 * reports its status. Loopback only, same guard as the webhook routes.
 * The runner does the real work and POSTs its payload to /api/bank-sync itself,
 * so the Sync button's existing poll (watching /api/linked syncedAt) still works.
 * No password is ever passed here — the runner never types credentials.
 * Hands-off by default: runs are headless (no window, no prompts). Pass
 * {headed: true} only to sign in again after the session expired — the app shows
 * a "Sign in again" button for exactly that case, and uses it to connect a new bank.
 * Any bank in the provider registry can be run; one run at a time, 60 s cooldown per bank.
 */
import { spawn } from 'child_process'
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { isLoopback } from './linked.mjs'
import { getSyncMode } from './sync-mode.mjs'
import { connectedBankIds, getProvider, safeBankId } from '../scripts/bank-sync/providers/index.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const RUNNER = path.join(ROOT, 'scripts', 'bank-sync', 'run.mjs')
const RUN_DIR = path.join(ROOT, 'data', 'bank-sync')
const LOG_FILE = path.join(RUN_DIR, 'last-run.log')
const STATUS_FILE = path.join(RUN_DIR, 'last-run.json')
const COOLDOWN_MS = 60_000

let current = null
/** Banks still waiting in a "Sync all" run (headless, one after another). */
let queue = []
const lastStartedAt = new Map()
let lastFinished = null

export function guard(req, res, next) {
  const origin = req.get('origin')
  const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
  if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
    res.status(403).json({ error: 'only available from Levels on this Mac' })
    return
  }
  next()
}

export function startLocalRun({ bank = 'koho', headed = false, dryRun = false, port = 8787 } = {}) {
  if (getSyncMode() !== 'local') {
    return { started: false, code: 'local-not-enabled', error: 'Local sync is not enabled. Set LEVELS_SYNC_MODE=local and restart the server.' }
  }
  if (bank === 'all') {
    if (current) return { started: false, code: 'already-running', error: 'A local sync run is already in progress.' }
    const ids = connectedBankIds(ROOT)
    if (!ids.length) return { started: false, code: 'no-banks', error: 'No bank is connected yet. Connect a bank first.' }
    const wait = (lastStartedAt.get('all') ?? 0) + COOLDOWN_MS - Date.now()
    if (wait > 0) return { started: false, code: 'cooldown', error: `Sync was just requested. Try again in ${Math.ceil(wait / 1000)} s.`, cooldownMs: wait }
    lastStartedAt.set('all', Date.now())
    queue = ids.slice(1)
    const r = spawnRun({ bank: ids[0], headed: false, dryRun, port })
    return { ...r, banks: ids }
  }
  const bankId = safeBankId(bank)
  if (!bankId || !getProvider(bankId)) {
    return { started: false, code: 'unknown-bank', error: 'Unknown bank.' }
  }
  bank = bankId
  if (current) {
    return { started: false, code: 'already-running', error: 'A local sync run is already in progress.' }
  }
  const wait = (lastStartedAt.get(bank) ?? 0) + COOLDOWN_MS - Date.now()
  if (wait > 0) {
    return { started: false, code: 'cooldown', error: `Sync was just requested. Try again in ${Math.ceil(wait / 1000)} s.`, cooldownMs: wait }
  }
  queue = []
  return spawnRun({ bank, headed, dryRun, port })
}

function spawnRun({ bank, headed, dryRun, port }) {
  mkdirSync(RUN_DIR, { recursive: true })
  const runId = `local-${Date.now().toString(36)}`
  const args = [RUNNER, '--bank', bank, ...(headed ? ['--headed'] : []), ...(dryRun ? ['--dry-run'] : [])]
  const logFd = openSync(LOG_FILE, 'a')
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, LEVELS_API_PORT: String(port) },
  })
  child.unref()
  lastStartedAt.set(bank, Date.now())
  current = { runId, bank, headed, dryRun, startedAt: new Date().toISOString(), pid: child.pid }
  const current0 = current
  child.on('exit', (code) => {
    lastFinished = { runId, bank, finishedAt: new Date().toISOString(), exitCode: code, ok: code === 0 }
    current = null
    try {
      let prev = {}
      try {
        prev = JSON.parse(readFileSync(STATUS_FILE, 'utf8'))
      } catch {
        prev = {}
      }
      writeFileSync(STATUS_FILE, JSON.stringify({ ...prev, ...lastFinished, log: LOG_FILE }, null, 2) + '\n', { mode: 0o600 })
      // A run killed before it wrote its own result still leaves a per-bank status.
      const bankFile = path.join(RUN_DIR, `status-${bank}.json`)
      let bankPrev = null
      try {
        bankPrev = JSON.parse(readFileSync(bankFile, 'utf8'))
      } catch {
        bankPrev = null
      }
      if (!dryRun && (!bankPrev || !(bankPrev.at >= current0.startedAt))) {
        writeFileSync(bankFile, JSON.stringify({ at: lastFinished.finishedAt, bank, ok: code === 0, code: code === 2 ? 'NEEDS_SIGNIN' : null, exitCode: code }, null, 2) + '\n', { mode: 0o600 })
      }
    } catch {
      /* status file is best-effort */
    }
    const next = queue.shift()
    if (next) {
      lastStartedAt.set(next, Date.now())
      try {
        spawnRun({ bank: next, headed: false, dryRun, port })
      } catch {
        queue = []
      }
    }
  })
  return { started: true, runId, mode: 'local', cooldownMs: 0 }
}

export function getLocalRunStatus() {
  let last = null
  try {
    if (existsSync(STATUS_FILE)) last = JSON.parse(readFileSync(STATUS_FILE, 'utf8'))
  } catch {
    last = null
  }
  return { mode: getSyncMode(), running: !!current, current, queue: [...queue], lastFinished, last }
}

export function registerLocalSyncRoutes(app, { port = 8787 } = {}) {
  app.post('/api/bank-sync/run', guard, (req, res) => {
    const r = startLocalRun({
      // "all" syncs every connected bank in turn (headless); a bank id runs just that bank.
      bank: typeof req.body?.bank === 'string' ? req.body.bank : req.body?.headed === true ? 'koho' : 'all',
      headed: req.body?.headed === true,
      dryRun: req.body?.dryRun === true,
      port,
    })
    res.json({ ok: r.started, mode: 'local', started: r.started, runId: r.runId, banks: r.banks, code: r.code, error: r.error, cooldownMs: r.cooldownMs ?? 0 })
  })
  app.get('/api/bank-sync/run', guard, (_req, res) => res.json(getLocalRunStatus()))
}

