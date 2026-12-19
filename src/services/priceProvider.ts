import { fetchMarketChart } from '@/banks'

/** Live price provider.
 *
 * Maintains an in-memory cache of symbol → current price. Prices are fetched
 * asynchronously via the market chart API and stored in the cache before any
 * selector reads them. A synchronous getter returns the latest cached price for
 * a symbol, falling back to the most recent successful price (never 0 or a
 * static placeholder) when a request fails.
 */

const priceCache = new Map<string, number>()

/** Fetch live prices for the given symbols and populate the cache.
 * On failure for a symbol, the previously cached price (if any) is retained.
 * Returns the symbols that were successfully updated. */
export async function fetchPrices(symbols: string[]): Promise<string[]> {
  const unique = [...new Set(symbols.filter(Boolean))] as string[]
  if (unique.length === 0) return []

  const updated: string[] = []

  await Promise.allSettled(
    unique.map(async (symbol) => {
      try {
        const result = await fetchMarketChart({
          symbol,
          range: '1D',
          type: 'equity',
          currency: 'CAD',
        })
        const price = result?.regularMarketPrice
        if (price != null && Number.isFinite(price) && price > 0) {
          priceCache.set(symbol, price)
          updated.push(symbol)
        }
        // On failure or invalid price: keep the last cached price (if any).
        // Never fall back to 0 or a static placeholder.
      } catch {
        // Keep the last cached price.
      }
    }),
  )

  return updated
}

/** Synchronous getter: returns the latest cached live price for a symbol,
 * or 0 if no price has ever been fetched for it. */
export function getLivePrice(symbol: string): number {
  const price = priceCache.get(symbol)
  return price ?? 0
}

/** Returns a copy of the full price cache (symbol → price). */
export function getPriceCache(): Map<string, number> {
  return new Map(priceCache)
}

/** Manually set a single price in the cache (e.g. from a quote polling hook). */
export function setPrice(symbol: string, price: number): void {
  if (Number.isFinite(price) && price > 0) {
    priceCache.set(symbol, price)
  }
}

/** Clear the entire price cache. */
export function clearPrices(): void {
  priceCache.clear()
}

export const priceProvider = {
  fetchPrices,
  getLivePrice,
  getPriceCache,
  setPrice,
  clearPrices,
}
