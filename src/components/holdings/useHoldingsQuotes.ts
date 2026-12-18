import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMarketChart } from '@/banks'
import type { LinkedHolding } from '@/linked'
import { computeQuote, type HoldingQuote } from './quote'

const POLL_INTERVAL_MS = 30_000

/** Fetch live quotes for every unique ticker among the given holdings. */
async function fetchQuotes(holdings: LinkedHolding[]): Promise<Map<string, HoldingQuote>> {
  const tickers = [...new Set(holdings.map((h) => h.ticker).filter(Boolean))] as string[]
  if (tickers.length === 0) return new Map()

  const results = await Promise.allSettled(
    tickers.map(async (symbol) => {
      const result = await fetchMarketChart({ symbol, range: '1D', type: 'equity', currency: 'CAD' })
      const quote = computeQuote({
        symbol,
        resolvedSymbol: result?.resolvedSymbol,
        regularMarketPrice: result?.regularMarketPrice ?? null,
        previousClose: result?.previousClose ?? null,
      })
      return quote ? [quote.symbol, quote] as [string, HoldingQuote] : null
    }),
  )

  const map = new Map<string, HoldingQuote>()
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) map.set(r.value[0], r.value[1])
  }
  return map
}

export function useHoldingsQuotes(holdings: LinkedHolding[]): Map<string, HoldingQuote> {
  const [quotes, setQuotes] = useState<Map<string, HoldingQuote>>(new Map())
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    if (!mounted.current) return
    const next = await fetchQuotes(holdings)
    if (mounted.current) setQuotes(next)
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

  return quotes
}
