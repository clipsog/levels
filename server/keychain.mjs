/**
 * Keychain management routes for bank login credentials.
 * Uses the macOS `security` CLI via scripts/keychain.mjs.
 * Loopback only, same guard as other local sync routes.
 */
import { isLoopback } from './linked.mjs'
import { getKeychainCredentials, setKeychainCredentials, deleteKeychainCredentials, hasKeychainCredentials } from '../scripts/keychain.mjs'
import { writeFileSync, readFileSync, unlinkSync, existsSync, mkdirSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const TWOFA_DIR = path.join(ROOT, 'data', 'bank-sync', 'twofa')

const HDR = { 'x-levels': '1' }

function ensureTwofaDir() {
  try {
    mkdirSync(TWOFA_DIR, { recursive: true })
  } catch {}
}

function twofaFile(bankId) {
  return path.join(TWOFA_DIR, `${bankId}.json`)
}

export function registerKeychainRoutes(app) {
  const guard = (req, res, next) => {
    const origin = req.get('origin')
    const localOrigin = !origin || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)
    if (!isLoopback(req) || !localOrigin || req.get('x-levels') !== '1') {
      res.status(403).json({ error: 'only available from Levels on this Mac' })
      return
    }
    next()
  }

  /** GET /api/keychain/:bankId - Check if credentials exist for a bank */
  app.get('/api/keychain/:bankId', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      const exists = await hasKeychainCredentials(bankId)
      let username = null
      if (exists) {
        const creds = await getKeychainCredentials(bankId)
        username = creds?.username ?? null
      }
      res.json({ ok: true, exists, username })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/keychain/:bankId - Save/update credentials for a bank */
  app.post('/api/keychain/:bankId', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      const { username, password } = req.body ?? {}
      if (!username || !password) {
        res.status(400).json({ error: 'username and password are required' })
        return
      }
      await setKeychainCredentials(bankId, username, password)
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** DELETE /api/keychain/:bankId - Remove credentials for a bank */
  app.delete('/api/keychain/:bankId', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      await deleteKeychainCredentials(bankId)
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** POST /api/keychain/:bankId/twofa - Sync runner requests 2FA code */
  app.post('/api/keychain/:bankId/twofa', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      ensureTwofaDir()
      writeFileSync(twofaFile(bankId), JSON.stringify({ requestedAt: new Date().toISOString() }), { mode: 0o600 })
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** GET /api/keychain/:bankId/twofa - UI polls for 2FA request */
  app.get('/api/keychain/:bankId/twofa', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      const file = twofaFile(bankId)
      if (!existsSync(file)) {
        res.json({ ok: true, pending: false })
        return
      }
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (data.code) {
        // Code has been submitted by user
        res.json({ ok: true, pending: false, code: data.code })
      } else {
        res.json({ ok: true, pending: true, requestedAt: data.requestedAt })
      }
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** PUT /api/keychain/:bankId/twofa - User submits 2FA code */
  app.put('/api/keychain/:bankId/twofa', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      const { code } = req.body ?? {}
      if (!code || !/^\d{4,8}$/.test(String(code))) {
        res.status(400).json({ error: 'valid 2FA code required' })
        return
      }
      const file = twofaFile(bankId)
      if (!existsSync(file)) {
        res.status(404).json({ error: 'no pending 2FA request' })
        return
      }
      const data = JSON.parse(readFileSync(file, 'utf8'))
      data.code = String(code)
      writeFileSync(file, JSON.stringify(data), { mode: 0o600 })
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** DELETE /api/keychain/:bankId/twofa - Runner consumes the 2FA code */
  app.delete('/api/keychain/:bankId/twofa', guard, async (req, res) => {
    try {
      const bankId = req.params.bankId
      const file = twofaFile(bankId)
      if (!existsSync(file)) {
        res.json({ ok: true, code: null })
        return
      }
      const data = JSON.parse(readFileSync(file, 'utf8'))
      const code = data.code ?? null
      unlinkSync(file)
      res.json({ ok: true, code })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })
}