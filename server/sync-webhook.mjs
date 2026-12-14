/**
 * "Sync" button support: Levels asks a Grok Bot routine (webhook) to run the bank sync.
 * The webhook URL and sender key live only in a local file (chmod 600, git-ignored),
 * never in the browser, and are never sent back to the UI in full.
 * When LEVELS_SYNC_MODE=local, the Sync button runs the local Playwright bank sync
 * instead (see server/local-sync.mjs); the webhook stays as the fallback mode.
 */
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { isLoopback } from './linked.mjs'
import { getSyncMode } from './sync-mode.mjs'
import { startLocalRun } from './local-sync.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const CONFIG_FILE = process.env.LEVELS_SYNC_CONFIG || path.join(ROOT, '.sync-webhook.json')

/** Change the header names here if the routine endpoint expects something else. */
export const KEY_HEADERS = [
  ['Authorization', (key) => `Bearer ${key}`],
  ['X-Webhook-Key', (key) => key],
]
const TIMEOUT_MS = 15_000
const COOLDOWN_MS = 60_000

let lastRequestAt = 0
let lastResult = null

export function readConfig() {
  try {
    if (!existsSync(CONFIG_FILE)) return null
    const c = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
    return c && typeof c.url === 'string' && typeof c.key === 'string' ? c : null
  } catch {
    return null
  }
}

function writeConfig(c) {
  writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2), { mode: 0o600 })
  chmodSync(CONFIG_FILE, 0o600)
}

function maskUrl(u) {
  try {
    const x = new URL(u)
    const rest = x.pathname + x.search
    return `${x.origin}${rest.length > 8 ? `/…${rest.slice(-4)}` : rest}`
  } catch {
    return '(invalid)'
  }
}

export function publicConfig() {
  const c = readConfig()
  const cooldown = Math.max(0, lastRequestAt + COOLDOWN_MS - Date.now())
  return {
    mode: getSyncMode(),
    configured: !!c,
    url: c ? maskUrl(c.url) : null,
    key: c ? (c.key.length > 4 ? `••••${c.key.slice(-4)}` : '••••') : null,
    updatedAt: c?.updatedAt ?? null,
    cooldownMs: cooldown,
    last: lastResult,
  }
}

function validUrl(u) {
  try {
    const x = new URL(u)
    return x.protocol === 'https:' || x.protocol === 'http:'
  } catch {
    return false
  }
}

async function postWebhook(c, extra = {}) {
  const headers = { 'content-type': 'application/json' }
  for (const [name, value] of KEY_HEADERS) headers[name] = value(c.key)
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(c.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'levels', requestedAt: new Date().toISOString(), ...extra }),
      signal: ctl.signal,
      redirect: 'error',
    })
    return { ok: res.ok, status: res.status }
  } catch (err) {
    return { ok: false, status: 0, error: err?.name === 'AbortError' ? 'timed out' : 'could not reach the webhook' }
  } finally {
    clearTimeout(t)
  }
}

/**
 * Only this Mac, and only from the Levels page itself: loopback socket, a custom header
 * (forces a CORS preflight, which this server never answers), and a local Origin if one is sent.
 */
function guard(req, res, next) {
  const origin = req.get('origin')
  const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
  if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
    res.status(403).json({ error: 'only available from Levels on this Mac' })
    return
  }
  next()
}

export function registerSyncRoutes(app) {
  app.get('/api/sync-settings', guard, (_req, res) => res.json(publicConfig()))

  app.put('/api/sync-settings', guard, (req, res) => {
    const prev = readConfig()
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : ''
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : ''
    const next = { url: url || prev?.url || '', key: key || prev?.key || '' }
    if (!validUrl(next.url)) return res.status(400).json({ error: 'Enter a valid webhook URL (https://…)' })
    if (!next.key) return res.status(400).json({ error: 'Enter the sender key' })
    writeConfig({ ...next, updatedAt: new Date().toISOString() })
    res.json(publicConfig())
  })

  app.delete('/api/sync-settings', guard, (_req, res) => {
    rmSync(CONFIG_FILE, { force: true })
    lastResult = null
    res.json(publicConfig())
  })

  const send = async (req, res, test) => {
    if (getSyncMode() === 'local') {
      if (test) {
        return res.json({ ok: false, error: 'Test is not available in local sync mode — press Sync to run a real sync.', code: 'local-mode' })
      }
      const r = startLocalRun({ bank: 'koho', headed: true })
      return res.json({ ok: r.started, mode: 'local', started: r.started, runId: r.runId, code: r.code, error: r.error, cooldownMs: r.cooldownMs ?? 0 })
    }
    const c = readConfig()
    // Expected outcomes answer 200 with ok:false so the browser console stays clean.
    if (!c) return res.json({ ok: false, error: 'Sync is not set up yet. Open Sync settings and add the webhook URL and sender key.', code: 'not-configured' })
    const wait = lastRequestAt + COOLDOWN_MS - Date.now()
    if (wait > 0) return res.json({ ok: false, error: `Sync was just requested. Try again in ${Math.ceil(wait / 1000)} s.`, code: 'cooldown', cooldownMs: wait })
    lastRequestAt = Date.now()
    const r = await postWebhook(c, test ? { test: true } : {})
    lastResult = { ...r, at: new Date().toISOString(), test }
    if (!r.ok) lastRequestAt = Date.now() - COOLDOWN_MS + 5_000 // failed: allow a retry after 5 s
    res.json({
      ok: r.ok,
      status: r.status,
      error: r.ok ? undefined : r.status ? `The webhook answered ${r.status}.` : `The webhook ${r.error}.`,
      cooldownMs: Math.max(0, lastRequestAt + COOLDOWN_MS - Date.now()),
    })
  }
  app.post('/api/request-sync', guard, (req, res) => send(req, res, false))
  app.post('/api/sync-settings/test', guard, (req, res) => send(req, res, true))
}
