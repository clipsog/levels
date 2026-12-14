/**
 * Connected banks for the app: GET /api/banks lists every bank Levels can connect
 * to with its connection state; DELETE /api/banks/:id disconnects one (deletes its
 * saved browser profile and its learned page selectors, after the app confirmed).
 * Loopback only, same guard as the local sync routes. No bank site is contacted here.
 * Bank passwords and 2FA codes are never stored anywhere: the saved browser profile
 * holds only the bank's own session cookies, as a normal browser would.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { getProvider, providerSummaries, resolveProfileDir, safeBankId } from '../scripts/bank-sync/providers/index.mjs'
import { getLocalRunStatus, guard } from './local-sync.mjs'
import { removeInstitution } from './linked.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  } catch {
    return null
  }
}

/** Pure-ish: the bank list with state. `linked` is the stored linked data (or null). */
export function bankStatuses({ root = ROOT, linked = null, run = null, exists = existsSync, read = readJson } = {}) {
  const runDir = path.join(root, 'data', 'bank-sync')
  return providerSummaries().map((b) => {
    const accounts = (linked?.accounts ?? []).filter((a) => a.institutionId === b.id)
    const inst = (linked?.institutions ?? []).find((i) => (i.institutionId || i.id) === b.id)
    const status = read(path.join(runDir, `status-${b.id}.json`))
    const progress = read(path.join(runDir, `progress-${b.id}.json`))
    const profile = exists(resolveProfileDir(root, b.id, exists))
    const learned = b.tuned ? true : exists(path.join(runDir, `${b.id}-selectors.json`))
    const running = !!run?.current && run.current.bank === b.id
    return {
      ...b,
      connected: accounts.length > 0 || (profile && learned && status?.ok === true),
      hasProfile: profile,
      learned,
      accounts: accounts.length,
      lastSync: inst?.updatedAt ?? (status?.ok ? status.at : null),
      lastResult: status ? { at: status.at ?? null, ok: status.ok === true, code: status.code ?? null } : null,
      needsSignIn: status?.code === 'NEEDS_SIGNIN',
      running,
      headed: running ? run.current.headed === true : false,
      progress: running && progress ? { phase: progress.phase, message: progress.message, at: progress.at } : null,
    }
  })
}

/**
 * Delete a bank's saved browser profile and learned selectors. KOHO's hand-tuned
 * data/bank-sync/koho-selectors.json is kept (it is code-like config, not a session).
 * The legacy flat KOHO profile (data/bank-browser itself) is emptied except for the
 * other banks' sub-profiles.
 */
export function disconnectBank(id, { root = ROOT } = {}) {
  const bankId = safeBankId(id)
  const provider = bankId && getProvider(bankId)
  if (!provider) return { ok: false, error: 'unknown bank' }
  const removed = []
  const baseDir = path.join(root, 'data', 'bank-browser')
  const profile = resolveProfileDir(root, bankId)
  if (profile === baseDir) {
    const keep = new Set(providerSummaries().map((b) => b.id))
    for (const name of existsSync(baseDir) ? readdirSync(baseDir) : []) {
      if (keep.has(name)) continue
      rmSync(path.join(baseDir, name), { recursive: true, force: true })
    }
    removed.push('browser profile')
  } else if (existsSync(profile)) {
    rmSync(profile, { recursive: true, force: true })
    removed.push('browser profile')
  }
  if (!provider.tuned) {
    const learned = path.join(root, 'data', 'bank-sync', `${bankId}-selectors.json`)
    if (existsSync(learned)) {
      rmSync(learned, { force: true })
      removed.push('learned pages')
    }
  }
  for (const f of [`status-${bankId}.json`, `progress-${bankId}.json`]) {
    rmSync(path.join(root, 'data', 'bank-sync', f), { force: true })
  }
  return { ok: true, removed }
}

export function registerBankRoutes(app, { loadLinked, saveLinked }) {
  app.get('/api/banks', guard, async (_req, res) => {
    try {
      const linked = await loadLinked()
      res.json({ banks: bankStatuses({ linked, run: getLocalRunStatus() }) })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })

  /** Body: {confirm: "<id>", removeData?: boolean}. The confirm must repeat the id. */
  app.delete('/api/banks/:id', guard, async (req, res) => {
    const id = safeBankId(req.params.id)
    if (!id || !getProvider(id)) {
      res.status(404).json({ error: 'unknown bank' })
      return
    }
    if (req.body?.confirm !== id) {
      res.status(400).json({ error: 'confirm must repeat the bank id' })
      return
    }
    const run = getLocalRunStatus()
    if (run.current) {
      res.status(409).json({ error: 'a bank sync is running — wait for it to finish' })
      return
    }
    try {
      const out = disconnectBank(id)
      let removedAccounts = 0
      let removedTransactions = 0
      if (out.ok && req.body?.removeData === true) {
        const r = removeInstitution(await loadLinked(), id)
        if (r.removedAccounts || r.removedTransactions) await saveLinked(r.linked)
        removedAccounts = r.removedAccounts
        removedTransactions = r.removedTransactions
      }
      res.json({ ...out, removedAccounts, removedTransactions })
    } catch (err) {
      res.status(500).json({ error: String(err) })
    }
  })
}
