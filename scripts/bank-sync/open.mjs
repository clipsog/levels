// Opens a bank's dedicated browser profile in a visible window, no automation. Close the window to exit.
import { chromium } from 'playwright'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getProvider, parseBankArg, resolveProfileDir } from './providers/index.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const bank = parseBankArg()
const provider = getProvider(bank)
if (!provider) {
  console.error(`Unknown provider "${bank}"`)
  process.exit(1)
}
const profileDir = resolveProfileDir(ROOT, bank)
const ctx = await chromium.launchPersistentContext(profileDir, { headless: false, args: ['--no-first-run'] })
const page = ctx.pages()[0] ?? (await ctx.newPage())
await page.goto(provider.loginUrl, { waitUntil: 'domcontentloaded' })
const done = async () => { await ctx.close().catch(() => {}); process.exit(0) }
process.on('SIGINT', done); process.on('SIGTERM', done)
ctx.on('close', () => process.exit(0))
page.on('close', done)
