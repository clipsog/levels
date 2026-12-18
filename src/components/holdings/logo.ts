/* Resolves a logo URL for a holding ticker.
 *
 * Uses the public Clearbit logo service (best-effort: we only have tickers,
 * not company domains, so missing logos fall back to a local placeholder).
 * Results are cached in memory so each symbol is resolved at most once per
 * session. Every network request is bounded by a 5s timeout and failures fall
 * back to the placeholder so the UI never blocks or breaks layout.
 */
const PLACEHOLDER_LOGO = '/assets/placeholder-logo.svg'
const LOGO_TIMEOUT_MS = 5_000
const logoCache = new Map<string, string>()

function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal, mode: 'cors' }).then((res) => {
    clearTimeout(timer)
    return res
  })
}

/** Resolve a logo URL for `symbol`. Returns the Clearbit URL when reachable,
 * otherwise the local placeholder. Never throws. */
export async function resolveLogoUrl(symbol: string): Promise<string> {
  if (!symbol) return PLACEHOLDER_LOGO
  const key = String(symbol).trim().toUpperCase()
  if (logoCache.has(key)) return logoCache.get(key)!

  const candidate = `https://logo.clearbit.com/${key.toLowerCase()}.com`
  try {
    const res = await fetchWithTimeout(candidate, LOGO_TIMEOUT_MS)
    const url = res.ok ? candidate : PLACEHOLDER_LOGO
    logoCache.set(key, url)
    return url
  } catch {
    logoCache.set(key, PLACEHOLDER_LOGO)
    return PLACEHOLDER_LOGO
  }
}

export { PLACEHOLDER_LOGO }
