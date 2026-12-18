/* Pure helpers for live holding quotes. Imported by the quote polling hook and
 * covered by unit tests (test/holdings-quote.test.mjs). No React, no network. */

export type QuoteInput = {
  symbol: string
  resolvedSymbol?: string
  regularMarketPrice: number | null
  previousClose: number | null
}

export type HoldingQuote = {
  symbol: string
  currentPrice: number
  dailyReturnPct: number
  logoUrl?: string
}

/** Build a quote from a market chart result. Returns null when the live price
 * or previous close is unavailable so callers can fall back gracefully. */
export function computeQuote(input: QuoteInput): HoldingQuote | null {
  const { regularMarketPrice, previousClose } = input
  if (previousClose == null || !Number.isFinite(previousClose) || previousClose === 0) return null
  if (!Number.isFinite(regularMarketPrice)) return null
  const currentPrice = Number(regularMarketPrice)
  const dailyReturnPct = ((currentPrice - previousClose) / previousClose) * 100
  return {
    symbol: input.resolvedSymbol || input.symbol,
    currentPrice,
    dailyReturnPct,
  }
}

/** Format a price as currency, e.g. $123.45. */
export function formatPrice(n: number): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
}

/** Format a daily return percentage with sign and two decimals, e.g. +1.23%. */
export function formatDailyReturn(pct: number): string {
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : ''
  return `${sign}${Math.abs(pct).toFixed(2)}%`
}

/** Tailwind color class for a daily return: green when positive, red when negative. */
export function returnColor(pct: number): string {
  return pct > 0 ? 'text-[#3ddc7a]' : pct < 0 ? 'text-[#f07a6a]' : 'text-muted-foreground'
}

/** Compute the percentage return from first to last chart point. Returns null
 * when there are fewer than two points or the first price is zero/missing. */
export function computeReturnFromPoints(points: Array<{ t: number; price: number }>): number | null {
  if (!points || points.length < 2) return null
  const first = points[0].price
  const last = points[points.length - 1].price
  if (!Number.isFinite(first) || !Number.isFinite(last) || first === 0) return null
  return ((last - first) / first) * 100
}
