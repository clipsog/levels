import express from 'express'
import path from 'path'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { syncLevelsTaggedBillsToShared } from './shared-subscription-sync.mjs'
import { isLoopback, mergeLinked, validateSync } from './linked.mjs'
import { registerSyncRoutes } from './sync-webhook.mjs'
import { registerLocalSyncRoutes } from './local-sync.mjs'
import { registerBankRoutes } from './banks.mjs'
import { registerPlaidRoutes } from './plaid.mjs'
import { registerMarketRoutes } from './market.mjs'
import { registerKeychainRoutes } from './keychain.mjs'
import { registerBitcoinRoutes } from './bitcoin-routes.mjs'
import { getSyncMode } from './sync-mode.mjs'
import { registerFxRoutes } from './fx.mjs'
import { cspMiddleware } from './csp.mjs'
import { startAutosync } from './plaid.mjs'
import { deleteState, getSharedPool, getStorageMode, loadState, saveState, storageHealth } from './storage.mjs'
import { networkCalls } from './network.mjs'
import { isEnvelope } from '../src/crypto.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Render cwd is repo root (`/opt/render/project/src`); also try relative to this file. */
function resolveDistDir() {
  const candidates = [
    path.join(process.cwd(), 'dist'),
    path.join(process.cwd(), 'build'),
    path.join(__dirname, '..', 'dist'),
    path.join(__dirname, '..', 'build'),
    path.join(__dirname, '..', '..', 'dist'),
  ]
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) return path.resolve(dir)
  }
  return null
}

const distDir = resolveDistDir()

/** Render and other hosts set PORT; local dev can use LEVELS_API_PORT. */
const PORT = Number(process.env.PORT ?? process.env.LEVELS_API_PORT ?? 8787)
const PROFILE_KEY = process.env.LEVELS_PROFILE_KEY ?? 'default'
const STORAGE = getStorageMode()

const app = express()
app.set('trust proxy', 1)
app.use(express.json({ limit: '3mb' }))

/** Content-Security-Policy on HTML responses (Plaid Link needs cdn.plaid.com). */
app.use(cspMiddleware)

/** Liveness for Render (must stay 200 or deploy never goes “Live”). */
app.get('/health', (_req, res) => {
  res.json({ ok: true, storage: STORAGE })
})
app.head('/health', (_req, res) => {
  res.sendStatus(200)
})

/** Readiness: in file mode this checks the local store, in Postgres mode the DB. */
app.get('/health/db', async (_req, res) => {
  const h = await storageHealth()
  if (h.ok) res.json(h)
  else res.status(503).json(h)
})

/** Every outbound call this app can make, and how to turn each off. */
app.get('/api/network', (_req, res) => {
  res.json({ storage: STORAGE, calls: networkCalls() })
})

app.get('/api/state', async (_req, res) => {
  try {
    const state = await loadState(PROFILE_KEY)
    res.json({ state: state ?? null })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

app.put('/api/state', async (req, res) => {
  try {
    const incoming = req.body?.state
    if (incoming == null || typeof incoming !== 'object') {
      res.status(400).json({ error: 'body.state (object) is required' })
      return
    }
    await saveState(PROFILE_KEY, incoming)
    if (STORAGE === 'postgres' && !isEnvelope(incoming)) {
      const sharedPool = await getSharedPool()
      if (sharedPool) {
        try {
          await syncLevelsTaggedBillsToShared(sharedPool, PROFILE_KEY, incoming)
        } catch (syncErr) {
          console.error('[levels] SHARED_FINANCE_DATABASE_URL sync failed:', syncErr)
        }
      }
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

/** Wipe the main state (forgot-passphrase start-over). Only from this machine. */
app.delete('/api/state', async (req, res) => {
  if (!isLoopback(req)) {
    res.status(403).json({ error: 'only available from localhost' })
    return
  }
  try {
    await deleteState(PROFILE_KEY)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

const LINKED_KEY = `${PROFILE_KEY}:linked`

/** Sync button: Grok Bot routine webhook, or the local Playwright bank sync when LEVELS_SYNC_MODE=local (see server/sync-webhook.mjs). */
if (process.env.LEVELS_SYNC_ENABLED !== '0') registerSyncRoutes(app)

/** Local bank sync trigger (POST /api/bank-sync/run, GET /api/bank-sync/run). Refuses when the mode is not local. */
registerLocalSyncRoutes(app, { port: PORT })

/** Keychain management for bank login credentials (GET/POST/DELETE /api/keychain/:bankId). Loopback only. */
registerKeychainRoutes(app)

/** Bitcoin watch-only wallets (settings/setup/sync under /api/bitcoin/*). Loopback + local page only. */
registerBitcoinRoutes(app)

/** Connected banks (GET /api/banks) and Disconnect (DELETE /api/banks/:id). Loopback only. */
registerBankRoutes(app, { loadLinked: async () => (await loadState(LINKED_KEY)) ?? null, saveLinked: (v) => saveState(LINKED_KEY, v) })

/** Plaid integration: Link token, token exchange, sync, disconnect. Loopback only. */
registerPlaidRoutes(app, { loadLinked: async () => (await loadState(LINKED_KEY)) ?? null, saveLinked: (v) => saveState(LINKED_KEY, v) })

/** Market chart proxy (Yahoo Finance). Loopback only. */
registerMarketRoutes(app)

/** Start Plaid auto-resync if previously enabled. */
;(async () => {
  try {
    const state = await loadState(`${PROFILE_KEY}:plaid-autosync`)
    if (state?.enabled) startAutosync({ port: PORT })
  } catch {
    /* ignore — auto-resync starts off */
  }
})()

/** USD→CAD rate for pending income (server-side, cached). */
if (process.env.LEVELS_FX_ENABLED !== '0') registerFxRoutes(app)

/** Read-only bank data imported by the sync (see scripts/import-bank-sync.mjs). */
app.get('/api/linked', async (_req, res) => {
  try {
    const linked = await loadState(LINKED_KEY)
    res.json({ linked: linked ?? null })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

/** Delete linked bank data (it is stored unencrypted). Only from this machine. */
app.delete('/api/linked', async (req, res) => {
  if (!isLoopback(req)) {
    res.status(403).json({ error: 'only available from localhost' })
    return
  }
  try {
    await deleteState(LINKED_KEY)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

/** Import a sync payload. Only accepted from this machine. */
app.post('/api/bank-sync', async (req, res) => {
  if (!isLoopback(req)) {
    res.status(403).json({ error: 'bank sync is only accepted from localhost' })
    return
  }
  const problem = validateSync(req.body)
  if (problem) {
    res.status(400).json({ error: problem })
    return
  }
  try {
    const prev = await loadState(LINKED_KEY)
    const merged = mergeLinked(prev ?? null, req.body)
    await saveState(LINKED_KEY, merged)
    const last = merged.history[merged.history.length - 1]
    res.json({
      ok: true,
      syncedAt: merged.syncedAt,
      accounts: merged.accounts.length,
      transactionsStored: merged.transactions.length,
      transactionsReceived: last.received,
      transactionsAdded: last.added,
      holdings: merged.holdings.length,
    })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

if (distDir) {
  /** Let serve-static handle `/` via index.html (Express 5 `app.get('/')` is unreliable here). */
  app.use(
    express.static(distDir, {
      index: 'index.html',
      fallthrough: true,
      dotfiles: 'ignore',
    }),
  )
  /** SPA: non-file GETs → index.html */
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path.startsWith('/api') || req.path.startsWith('/health')) return next()
    res.sendFile('index.html', { root: distDir }, (err) => (err ? next(err) : undefined))
  })
} else {
  app.get('/', (_req, res) => {
    res
      .status(503)
      .type('text')
      .send(
        `Levels UI missing: no dist/index.html. Run "npm run build" before start. cwd=${process.cwd()} __dirname=${__dirname}`,
      )
  })
}

app.listen(PORT, '127.0.0.1', () => {
  const mode = distDir ? `API + static (${distDir})` : 'API only (no dist)'
  console.log(`Levels listening on 127.0.0.1:${PORT} — ${mode} — storage=${STORAGE}`)
  console.log(`[levels] cwd=${process.cwd()} __dirname=${__dirname}`)
  console.log(`[levels] sync mode=${getSyncMode()}${getSyncMode() === 'local' ? ' (local bank sync)' : ' (Grok webhook)'}`)
  if (STORAGE === 'postgres') console.log('[levels] Postgres mode (LEVELS_STORAGE=postgres)')
})
