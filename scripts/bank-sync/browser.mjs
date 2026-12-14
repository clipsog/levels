/** Small browser helpers shared by providers and the runner. */

/** Bounded settle after a navigation: never a hard networkidle wait. */
export async function settle(page, { idleMs = 8_000, extraMs = 1_500 } = {}) {
  await page.waitForLoadState('domcontentloaded', { timeout: 30_000 }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: idleMs }).catch(() => {})
  await page.waitForTimeout(extraMs)
}

async function setWindowState(page, windowState) {
  try {
    const cdp = await page.context().newCDPSession(page)
    const { windowId } = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } })
    await cdp.detach().catch(() => {})
    return true
  } catch {
    return false
  }
}

/**
 * After sign-in the visible window gets out of the way (minimized) while the sync
 * keeps going in the same browser session. Closing it would lose banks' session-only
 * cookies, so the session would be gone before the first page is read.
 */
export const minimizeWindow = (page) => setWindowState(page, 'minimized')
export const restoreWindow = (page) => setWindowState(page, 'normal')

/** Scroll until the row count stops growing (lazy lists). */
export async function scrollToLoad(page, rowSelector, maxRounds = 8) {
  let prev = -1
  for (let r = 0; r < maxRounds; r++) {
    let count = 0
    try {
      count = rowSelector ? await page.locator(rowSelector).count() : 0
    } catch {
      count = 0
    }
    if (count > 0 && count === prev) break
    prev = count
    try {
      if (count > 0) await page.locator(rowSelector).last().scrollIntoViewIfNeeded({ timeout: 3_000 })
      else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    } catch {
      break
    }
    await page.waitForTimeout(800)
  }
}
