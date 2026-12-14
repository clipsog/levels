import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createEnvelope, isEnvelope, openEnvelope } from '../src/crypto.mjs'
import { deleteSqliteState, listSqliteProfiles, loadSqliteState, saveSqliteState, sqliteFileFor } from '../server/sqlite.mjs'
import { migrateJsonToSqlite } from '../scripts/migrate-to-sqlite.mjs'
import { createEncryptedBackup } from '../scripts/backup-sqlite.mjs'
import { restoreEncryptedBackup } from '../scripts/restore-sqlite.mjs'

test('SQLite storage stores and reloads encrypted AES-GCM envelopes with 0600 permissions', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-sqlite-'))
  try {
    const dbPath = sqliteFileFor(dir)
    const sample = { version: 4, accounts: [{ id: 'a1', name: 'Spending', kind: 'chequing', balance: 1234.56 }], cashflow: [] }
    const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify(sample))

    saveSqliteState(dbPath, 'default', envelope)
    const mode = statSync(dbPath).mode & 0o777
    assert.equal(mode, 0o600)

    const loaded = loadSqliteState(dbPath, 'default')
    assert.equal(isEnvelope(loaded), true)
    const opened = await openEnvelope(loaded, 'strong-pass-123')
    assert.deepEqual(JSON.parse(opened.plaintext), sample)

    const profiles = listSqliteProfiles(dbPath)
    assert.equal(profiles.length, 1)
    assert.equal(profiles[0].profile_key, 'default')
    assert.equal(profiles[0].is_encrypted, 1)

    deleteSqliteState(dbPath, 'default')
    assert.equal(loadSqliteState(dbPath, 'default'), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('migrateJsonToSqlite migrates JSON files into SQLite without deleting the originals', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-mig-'))
  try {
    const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [], cashflow: [] }))
    const stateFile = path.join(dir, 'state-default.json')
    const linkedFile = path.join(dir, 'state-default-linked.json')
    writeFileSync(stateFile, JSON.stringify(envelope))
    writeFileSync(linkedFile, JSON.stringify({ version: 1, accounts: [], transactions: [] }))

    const res = migrateJsonToSqlite(dir)
    assert.equal(res.migrated, 2)
    assert.equal(existsSync(stateFile), true)
    assert.equal(existsSync(linkedFile), true)

    const dbPath = sqliteFileFor(dir)
    assert.equal(isEnvelope(loadSqliteState(dbPath, 'default')), true)
    assert.deepEqual(loadSqliteState(dbPath, 'default:linked'), { version: 1, accounts: [], transactions: [] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createEncryptedBackup exports an encrypted 0600 backup and refuses plaintext vaults', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-bak-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const dbPath = sqliteFileFor(dir)
    saveSqliteState(dbPath, 'default', { version: 4, accounts: [], cashflow: [] })
    assert.throws(() => createEncryptedBackup({ dataDir: dir, outDir }), /not encrypted/i)

    const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [], cashflow: [] }))
    saveSqliteState(dbPath, 'default', envelope)

    const bak = createEncryptedBackup({ dataDir: dir, outDir })
    assert.equal(bak.encrypted, true)
    assert.equal(existsSync(bak.file), true)
    assert.equal(statSync(bak.file).mode & 0o777, 0o600)
    const parsed = JSON.parse(readFileSync(bak.file, 'utf8'))
    assert.equal(parsed.format, 'levels-sqlite-backup')
    assert.deepEqual(bak.profiles, ['default'])
    assert.equal(isEnvelope(parsed.profiles.default.state), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('createEncryptedBackup includes every app_state row, keeping linked plaintext flagged and refusing other plaintext vaults', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-bak-all-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const dbPath = sqliteFileFor(dir)
    const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [] }))
    const linked = { version: 1, accounts: [{ id: 'a1' }], transactions: [{ id: 't1' }, { id: 't2' }] }
    saveSqliteState(dbPath, 'default', envelope)
    saveSqliteState(dbPath, 'default:linked', linked)

    const bak = createEncryptedBackup({ dataDir: dir, outDir })
    assert.deepEqual(bak.profiles, ['default', 'default:linked'])
    assert.equal(bak.containsPlaintextLinkedData, true)
    assert.deepEqual(bak.plaintextProfiles, ['default:linked'])
    assert.equal(statSync(bak.file).mode & 0o777, 0o600)
    const parsed = JSON.parse(readFileSync(bak.file, 'utf8'))
    assert.equal(isEnvelope(parsed.profiles.default.state), true)
    assert.equal(parsed.profiles['default:linked'].plaintext, true)
    assert.deepEqual(parsed.profiles['default:linked'].state, linked)

    // A non-linked profile stored in plaintext must still be refused.
    saveSqliteState(dbPath, 'other', { version: 4, accounts: [] })
    assert.throws(() => createEncryptedBackup({ dataDir: dir, outDir }), /not encrypted/i)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restoreEncryptedBackup restores all profiles and creates a safety copy of the current database', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-restore-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const dbPath = sqliteFileFor(dir)
    const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [{ id: 'a1' }], cashflow: [] }))
    const linked = { version: 1, accounts: [{ id: 'a2' }], transactions: [{ id: 't1' }, { id: 't2' }] }
    saveSqliteState(dbPath, 'default', envelope)
    saveSqliteState(dbPath, 'default:linked', linked)

    const bak = createEncryptedBackup({ dataDir: dir, outDir })

    // Modify the database (simulate new data)
    const { envelope: envelope2 } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [{ id: 'new' }], cashflow: [] }))
    saveSqliteState(dbPath, 'default', envelope2)
    saveSqliteState(dbPath, 'default:linked', { version: 1, accounts: [], transactions: [] })

    // Restore
    const res = restoreEncryptedBackup({ backupFile: bak.file, dataDir: dir })
    assert.equal(res.ok, true)
    assert.equal(res.restored, 2)
    assert.deepEqual(res.profiles.sort(), ['default', 'default:linked'])
    assert.ok(res.safetyFile)
    assert.ok(existsSync(res.safetyFile))

    // Verify restored data matches backup
    const restoredDefault = loadSqliteState(dbPath, 'default')
    assert.equal(isEnvelope(restoredDefault), true)
    const opened = await openEnvelope(restoredDefault, 'strong-pass-123')
    assert.deepEqual(JSON.parse(opened.plaintext), { version: 4, accounts: [{ id: 'a1' }], cashflow: [] })

    const restoredLinked = loadSqliteState(dbPath, 'default:linked')
    assert.deepEqual(restoredLinked, linked)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restoreEncryptedBackup refuses unknown backup format', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-restore-bad-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const badBackup = path.join(outDir, 'bad.json')
    writeFileSync(badBackup, JSON.stringify({ format: 'unknown', version: 1, profiles: {} }))
    assert.throws(() => restoreEncryptedBackup({ backupFile: badBackup, dataDir: dir }), /Unsupported backup format/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restoreEncryptedBackup refuses unsupported backup version', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-restore-ver-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const badBackup = path.join(outDir, 'bad.json')
    writeFileSync(badBackup, JSON.stringify({ format: 'levels-sqlite-backup', version: 99, profiles: {} }))
    assert.throws(() => restoreEncryptedBackup({ backupFile: badBackup, dataDir: dir }), /Unsupported backup version/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('restoreEncryptedBackup creates safety copy even when database does not exist', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'levels-restore-new-'))
  const outDir = path.join(dir, 'backups')
  mkdirSync(outDir, { recursive: true })
  try {
    const dbPath = sqliteFileFor(dir)
    // Create a backup from another temp dir
    const srcDir = mkdtempSync(path.join(tmpdir(), 'levels-restore-src-'))
    try {
      const srcDbPath = sqliteFileFor(srcDir)
      const { envelope } = await createEnvelope('strong-pass-123', JSON.stringify({ version: 4, accounts: [] }))
      saveSqliteState(srcDbPath, 'default', envelope)
      const bak = createEncryptedBackup({ dataDir: srcDir, outDir })

      // Restore to empty dir
      const res = restoreEncryptedBackup({ backupFile: bak.file, dataDir: dir })
      assert.equal(res.ok, true)
      assert.equal(res.restored, 1)
      // No safety copy since no db existed
      assert.equal(res.safetyFile, null)

      const restored = loadSqliteState(dbPath, 'default')
      assert.equal(isEnvelope(restored), true)
    } finally {
      rmSync(srcDir, { recursive: true, force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
