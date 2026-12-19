import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMarketChart } from '@/banks'
import { computeQuote, type HoldingQuote } from './quote'
import { resolveLogoUrl } from './logo'
import { priceProvider } from '@/services/priceProvider'

const POLL_INTERVAL_MS = 30_000

/** Fetch live quotes (+ logo URL) for every unique ticker among the given
 * holdings. Quotes come from the market chart service; logos are resolved
 * best-effort from a public logo service with a placeholder fallback. */
async function fetchQuotes(holdings: Array<{ ticker: string; qty?: number }>): Promise<Map<string, HoldingQuote>> {
  const tickers = [...new Set(holdings.map((h) => h.ticker).filter(Boolean))] as string[]
  if (tickers.length === 0) return new Map()

  const quoteResults = await Promise.allSettled(
    tickers.map(async (symbol) => {
      const result = await fetchMarketChart({ symbol, range: '1D', type: 'equity', currency: 'CAD' })
      const quote = computeQuote({
        symbol,
        resolvedSymbol: result?.resolvedSymbol,
        regularMarketPrice: result?.regularMarketPrice ?? null,
        previousClose: result?.previousClose ?? null,
      })
      return quote ? [symbol, quote] as [string, HoldingQuote] : null
    }),
  )

  const quotesBySymbol = new Map<string, HoldingQuote>()
  for (const r of quoteResults) {
    if (r.status === 'fulfilled' && r.value) quotesBySymbol.set(r.value[0], r.value[1])
  }

  // Resolve logos in parallel (cached per symbol, 5s timeout, placeholder fallback).
  const logoResults = await Promise.allSettled(
    tickers.map(async (symbol) => {
      const logoUrl = await resolveLogoUrl(symbol)
      return [symbol, logoUrl] as [string, string]
    }),
  )
  const logosBySymbol = new Map<string, string>()
  for (const r of logoResults) {
    if (r.status === 'fulfilled') logosBySymbol.set(r.value[0], r.value[1])
  }

  // Merge logo URLs into quotes.
  const map = new Map<string, HoldingQuote>()
  for (const [symbol, quote] of quotesBySymbol) {
    map.set(symbol, { ...quote, logoUrl: logosBySymbol.get(symbol) })
    // Populate the price provider cache so selectors can read live prices
    // synchronously via getLivePrice().
    priceProvider.setPrice(symbol, quote.currentPrice)
  }
  return map
}

export function useHoldingsQuotes(holdings: Array<{ ticker: string; qty?: number }>): {
  quotes: Map<string, HoldingQuote>
  refresh: () => void
  loading: boolean
} {
  const [quotes, setQuotes] = useState<Map<string, HoldingQuote>>(new Map())
  const [loading, setLoading] = useState(false)
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    if (!mounted.current) return
    setLoading(true)
    try {
      const next = await fetchQuotes(holdings)
      if (mounted.current) setQuotes(next)
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [holdings])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = setInterval(refresh, POLL_INTERVAL_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
    }
  }, [refresh])

  return { quotes, refresh, loading }
}
