import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMarketChart } from '@/banks'
import type { LinkedHolding } from '@/linked'
import type { HoldingTimeframe } from '@/linked'
import { computeReturnFromPoints } from './quote'

const RETURN_FETCH_RANGE: Record<HoldingTimeframe, string> = {
  '1D': '1D',
  '1W': '1W',
  '1M': '1M',
  YTD: 'YTD',
  ALL: 'ALL',
}

/** Fetch timeframe-based returns for every unique ticker among the holdings. */
async function fetchTimeframeReturns(
  holdings: LinkedHolding[],
  timeframe: HoldingTimeframe,
): Promise<Map<string, number>> {
  const tickers = [...new Set(holdings.map((h) => h.ticker).filter(Boolean))] as string[]
  if (tickers.length === 0) return new Map()

  const results = await Promise.allSettled(
    tickers.map(async (symbol) => {
      const result = await fetchMarketChart({
        symbol,
        range: RETURN_FETCH_RANGE[timeframe],
        type: 'equity',
        currency: 'CAD',
      })
      const pct = computeReturnFromPoints(result?.points ?? [])
      return pct != null ? [symbol, pct] as [string, number] : null
    }),
  )

  const map = new Map<string, number>()
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) map.set(r.value[0], r.value[1])
  }
  return map
}

export function useHoldingsTimeframeReturns(
  holdings: LinkedHolding[],
  timeframe: HoldingTimeframe,
): Map<string, number> {
  const [returns, setReturns] = useState<Map<string, number>>(new Map())
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    if (!mounted.current) return
    const next = await fetchTimeframeReturns(holdings, timeframe)
    if (mounted.current) setReturns(next)
  }, [holdings, timeframe])

  useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
    }
  }, [refresh])

  return returns
}
