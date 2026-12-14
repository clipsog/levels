/** Which sync the Sync button uses. 'local' = Playwright bank sync on this Mac; anything else = Grok webhook. */
export function getSyncMode() {
  return (process.env.LEVELS_SYNC_MODE ?? 'webhook').trim().toLowerCase() === 'local' ? 'local' : 'webhook'
}
