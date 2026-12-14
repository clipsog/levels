/**
 * Open the installed Google Chrome as a normal browser, then attach Playwright
 * over the local debugging port.
 *
 * Playwright's own launch uses "Google Chrome for Testing" and sets
 * navigator.webdriver. Desjardins blocked that window with Access Denied
 * (Akamai waf-failover) on the sign-in step. A Chrome started this way keeps
 * webdriver false and identifies as Google Chrome.
 *
 * The debugging port listens on 127.0.0.1 only.
 */
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readlinkSync, unlinkSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { chromium } from 'playwright'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

/** Drop a stale Chrome singleton lock left by Chrome for Testing, if its process is gone. */
function clearStaleSingleton(profileDir) {
  const lock = path.join(profileDir, 'SingletonLock')
  if (!existsSync(lock)) return
  let target = ''
  try {
    target = readlinkSync(lock)
  } catch {
    return
  }
  const pid = Number(String(target).split('-').pop())
  if (!Number.isInteger(pid) || pid <= 0) return
  try {
    process.kill(pid, 0)
    return
  } catch {
    /* owner is gone */
  }
  for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    try {
      unlinkSync(path.join(profileDir, name))
    } catch {
      /* ignore */
    }
  }
}

async function waitForDebugger(port, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('Google Chrome did not open its local debugging port.')
}

function existingChrome(profileDir) {
  let out = ''
  try {
    out = execFileSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return null
  }
  const needle = `--user-data-dir=${profileDir}`
  for (const line of out.split('\n')) {
    if (!line.includes(needle) || !line.includes('/MacOS/Google Chrome')) continue
    if (line.includes('Helper')) continue
    const match = line.match(/--remote-debugging-port=(\d+)/)
    const pid = Number(line.trim().split(/\s+/)[0])
    if (match && Number.isInteger(pid)) return { port: Number(match[1]), pid }
  }
  return null
}

async function attachExisting(port) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const context = browser.contexts()[0]
  if (!context) throw new Error('Google Chrome opened without a browser profile.')
  return { browser, context, child: null }
}

/** A Chrome left running with every tab closed rejects Playwright until a tab exists. */
async function openBlankTarget(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
  if (!res.ok) throw new Error('Google Chrome did not open a tab.')
}

async function reuseExisting(existing) {
  const version = await fetch(`http://127.0.0.1:${existing.port}/json/version`)
  if (!version.ok) return null
  try {
    return await attachExisting(existing.port)
  } catch (err) {
    const message = String(err.message || err)
    if (!message.includes('context management is not supported') && !message.includes('without a browser profile')) {
      throw err
    }
  }
  await openBlankTarget(existing.port)
  return await attachExisting(existing.port)
}

export async function launchNormalChrome(profileDir) {
  if (!existsSync(CHROME)) {
    throw new Error('Google Chrome is not installed in /Applications.')
  }
  clearStaleSingleton(profileDir)
  // A previous run can leave this profile's Chrome open. Starting Chrome again
  // then joins that window and never opens the new debugging port, which is
  // "Could not read this bank."
  const existing = existingChrome(profileDir)
  if (existing) {
    try {
      const reused = await reuseExisting(existing)
      if (reused) return reused
    } catch {
      // The leftover Chrome is still holding this profile, so a second launch
      // cannot open its own debugging port. Close only this profile's Chrome.
    }
    try { process.kill(existing.pid, 'SIGTERM') } catch { /* already gone */ }
    const start = Date.now()
    while (Date.now() - start < 5000) {
      try { process.kill(existing.pid, 0) } catch { break }
      await new Promise((r) => setTimeout(r, 150))
    }
    clearStaleSingleton(profileDir)
  }
  const port = await freePort()
  const child = spawn(
    CHROME,
    [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      'about:blank',
    ],
    { stdio: 'ignore', detached: true },
  )
  child.unref()
  try {
    await waitForDebugger(port)
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    const context = browser.contexts()[0]
    if (!context) throw new Error('Google Chrome opened without a browser profile.')
    return { browser, context, child }
  } catch (err) {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      try { child.kill('SIGTERM') } catch { /* already gone */ }
    }
    throw err
  }
}

export async function closeNormalChrome(browser, child) {
  if (browser) await browser.close().catch(() => {})
  if (child?.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      try { child.kill('SIGTERM') } catch { /* already gone */ }
    }
  }
}
