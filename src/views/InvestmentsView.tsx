import { useEffect, useMemo, useState } from 'react'
import { Landmark, Plus, TrendingUp, TrendingDown } from 'lucide-react'
import { motion } from 'motion/react'
import { PriceChart } from '@/components/PriceChart'
import { Badge } from '@/components/obsidian/badge'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/obsidian/empty'
import { Spinner } from '@/components/obsidian/spinner'
import {
  ago,
  instShort,
  linked,
  type HoldingDisplayMode,
  type HoldingTimeframe,
  loadHoldingViewPrefs,
} from '@/linked'
import { fetchMarketChart, type MarketChartResult } from '@/banks'
import type { LinkedHolding } from '@/linked'
import { useHoldingsQuotes } from '@/components/holdings/useHoldingsQuotes'
import { useHoldingsTimeframeReturns } from '@/components/holdings/useHoldingsTimeframeReturns'
import { HoldingItem } from '@/components/holdings/HoldingItem'
import { ViewControls } from '@/components/holdings/ViewControls'
import { MaskedValue } from '@/components/MaskedValue'

export function InvestmentsView({ onOpenConnections }: { onOpenConnections: () => void }) {
  const l = linked()
  const accounts = useMemo(() => (l ? l.accounts.filter((a) => a.class === 'investment') : []), [l])
  const allHoldings = useMemo(() => (l ? l.holdings : []), [l])
  const investmentTxs = useMemo(() => (l ? l.investmentTransactions : []), [l])

  if (!l) {
    return (
      <motion.div
        key="investments-view"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="space-y-5"
      >
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
              Investments
            </h1>
            <div className="text-sm text-muted-foreground">Investment accounts and holdings</div>
          </div>
        </header>
        <Card className="ob-card-surface">
          <CardContent className="py-6">
            <Empty className="border border-dashed border-white/10">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="bg-white/[0.06] text-foreground">
                  <Landmark className="size-5" />
                </EmptyMedia>
                <EmptyTitle>No investment data synced yet</EmptyTitle>
                <EmptyDescription>
                  Connect an investment institution in Connections to pull your holdings and recent trades.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      </motion.div>
    )
  }

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [range, setRange] = useState<string>('1Y')
  const [mode, setMode] = useState<HoldingDisplayMode>('value')
  const [timeframe, setTimeframe] = useState<HoldingTimeframe>('1D')

  // Load persisted view prefs.
  useEffect(() => {
    const prefs = loadHoldingViewPrefs()
    setMode(prefs.mode)
    setTimeframe(prefs.timeframe)
  }, [])

  const [chartData, setChartData] = useState<MarketChartResult | null>(null)
  const [chartLoading, setChartLoading] = useState(false)
  const [chartError, setChartError] = useState('')

  const holdings = useMemo(() => {
    if (allHoldings.length === 0) return []
    const byTicker = new Map<string, LinkedHolding>()
    for (const h of allHoldings) {
      const key = h.ticker || h.name
      const cur = byTicker.get(key)
      if (!cur || (h.value ?? 0) > (cur.value ?? 0)) byTicker.set(key, h)
    }
    return [...byTicker.values()].sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  }, [allHoldings])

  // Live quotes for all held tickers, refreshed on a 30s poll interval.
  const { quotes } = useHoldingsQuotes(holdings)

  // Timeframe-based returns for all held tickers.
  const timeframeReturns = useHoldingsTimeframeReturns(holdings, timeframe)

  const selected = useMemo(() => holdings.find((h) => h.id === selectedId) ?? holdings[0] ?? null, [holdings, selectedId])

  // Default selection: largest holding by value with a ticker.
  useEffect(() => {
    if (selectedId === null && holdings.length > 0) {
      const withTicker = holdings.find((h) => h.ticker)
      setSelectedId(withTicker ? withTicker.id : holdings[0].id)
    }
  }, [holdings, selectedId])

  // Fetch chart for the selected holding.
  useEffect(() => {
    let cancelled = false
    if (!selected || !selected.ticker) {
      setChartData(null)
      setChartError('')
      return
    }
    setChartLoading(true)
    setChartError('')
    void (async () => {
      try {
        const data = await fetchMarketChart({
          symbol: selected.ticker,
          range,
          type: 'equity',
          currency: 'CAD',
        })
        if (cancelled) return
        if (data) setChartData(data)
        else setChartError('Market data unavailable for this symbol.')
      } catch {
        if (cancelled) return
        setChartError('Market data unavailable for this symbol.')
      } finally {
        if (cancelled) return
        setChartLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selected, range])

  const totalValue = holdings.reduce((sum, h) => sum + (h.value ?? 0), 0)
  const totalCost = holdings.reduce((sum, h) => sum + (h.cost ?? 0), 0)
  const totalGain = totalValue - (totalCost || 0)
  const totalGainPct = totalCost ? (totalGain / totalCost) * 100 : 0

  const byAccount = useMemo(() => {
    const map = new Map<string, LinkedHolding[]>()
    for (const h of holdings) {
      const list = map.get(h.accountId) ?? []
      list.push(h)
      map.set(h.accountId, list)
    }
    return map
  }, [holdings])

  const handleSelect = (h: LinkedHolding) => {
    setSelectedId(h.id)
  }

  return (
    <motion.div
      key="investments-view"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-5"
    >
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
            Investments
          </h1>
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
            <span>{accounts.length} investment account{accounts.length === 1 ? '' : 's'}</span>
            <span className="relative flex -mr-1">
              <span className="absolute inset-0 flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-muted-foreground">
                Synced {ago(l.syncedAt)}
              </span>
            </span>
          </div>
        </div>
        {holdings.length === 0 && (
          <Button type="button" size="sm" variant="outline" onClick={onOpenConnections}>
            <Plus className="size-3.5" /> Connect investment institution
          </Button>
        )}
      </header>

      {holdings.length === 0 ? (
        <Card className="ob-card-surface py-6">
          <CardContent className="px-5">
            <Empty className="border border-dashed border-white/10 py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="bg-white/[0.06] text-foreground">
                  <TrendingUp className="size-5" />
                </EmptyMedia>
                <EmptyTitle>No holdings yet</EmptyTitle>
                <EmptyDescription>
                  Connect an investment institution (e.g. Wealthsimple TFSA/brokerage) in Connections to see your positions.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
            <div className="flex justify-end pt-3">
              <Button type="button" size="sm" variant="outline" onClick={onOpenConnections}>
                <Plus className="size-3.5" /> Connect investment institution
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Price chart card */}
          <Card className="ob-card-surface">
            <CardContent className="px-0">
              {chartLoading && !chartData ? (
                <div className="px-5 py-10 flex items-center gap-3">
                  <Spinner className="size-5" />
                  <span className="text-sm text-muted-foreground">Loading price chart…</span>
                </div>
              ) : chartError && !chartData ? (
                <div className="px-5 py-8 text-center">
                  <p className="text-sm text-[#f07a6a]">{chartError}</p>
                  <Button type="button" size="sm" variant="outline" onClick={() => void (() => {})} className="mt-3">
                    Retry
                  </Button>
                </div>
              ) : chartData ? (
                <PriceChart
                  points={chartData.points.map((p) => ({ t: p.t, price: p.price }))}
                  range={chartData.range}
                  rangeLabel={chartData.rangeLabel}
                  currency={chartData.currency}
                  marketState={chartData.marketState}
                  regularMarketPrice={chartData.regularMarketPrice}
                  previousClose={chartData.previousClose}
                  avgBuyPrice={selected && selected.qty > 0 && selected.cost != null && selected.cost > 0 ? selected.cost / selected.qty : null}
                  onRangeChange={(next) => setRange(next)}
                />
              ) : null}
            </CardContent>
          </Card>

          {/* Ticker pills to switch holdings */}
          <div className="flex flex-wrap gap-1.5">
            {holdings.map((h) => {
              const active = h.id === selectedId
              const hasTicker = !!h.ticker
              return (
                <Button
                  key={h.id}
                  type="button"
                  size="sm"
                  variant={active ? 'default' : 'outline'}
                  disabled={!hasTicker}
                  onClick={() => void handleSelect(h)}
                  className={`text-xs shrink-0 whitespace-nowrap ${
                    active
                      ? 'bg-white/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                      : 'text-white/60 hover:text-foreground hover:bg-white/[0.06]'
                  } ${!hasTicker ? 'text-white/30 pointer-events-none' : ''}`}
                >
                  {h.ticker || h.name}
                </Button>
              )
            })}
          </div>

          {/* Portfolio summary */}
          <Card className="ob-card-surface py-4">
            <CardContent className="px-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3.5">
                  <div className="text-xs text-muted-foreground">Total value</div>
                  <div className="num text-xl font-semibold text-foreground"><MaskedValue value={totalValue} /></div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3.5">
                  <div className="text-xs text-muted-foreground">Cost basis</div>
                  <div className="num text-xl font-semibold text-foreground"><MaskedValue value={totalCost} /></div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-3.5">
                  <div className="text-xs text-muted-foreground">Unrealized gain/loss</div>
                  <div className={`num text-xl font-semibold ${totalGain >= 0 ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>
                    {totalGain >= 0 ? '+' : ''}<MaskedValue value={totalGain} /> ({totalGainPct >= 0 ? '+' : ''}${totalGainPct.toFixed(1)}%)
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* View mode + timeframe controls */}
          <ViewControls
            mode={mode}
            timeframe={timeframe}
            onModeChange={setMode}
            onTimeframeChange={setTimeframe}
          />

          {/* Holdings table, grouped by investment account */}
          <section aria-label="Holdings">
            {accounts.map((a) => {
              const pos = (byAccount.get(a.id) ?? []).sort((x, y) => (y.value ?? 0) - (x.value ?? 0))
              if (pos.length === 0) return null
              const acctValue = pos.reduce((sum, p) => sum + (p.value ?? 0), 0)
              const acctCost = pos.reduce((sum, p) => sum + (p.cost ?? 0), 0)
              return (
                <Card key={a.id} className="ob-card-surface py-4">
                  <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{a.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {instShort(a.institution)}{a.mask ? ` · ••${a.mask}` : ''} · <MaskedValue value={acctValue} />
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className={`border-white/10 bg-white/[0.04] text-white/65 font-normal shrink-0 ${
                        acctValue >= (acctCost || 0) ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'
                      }`}
                    >
                      {acctValue >= (acctCost || 0) ? '+' : ''}{(((acctValue - (acctCost || 0)) / (acctCost || 1)) * 100).toFixed(1)}%
                    </Badge>
                  </CardHeader>
                  <CardContent className="px-5">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm divide-y divide-white/[0.06]">
                        <thead>
                          <tr className="text-xs text-muted-foreground">
                            <th className="text-left pb-2 pr-4">Security</th>
                            <th className="text-left pb-2 pr-4">Ticker</th>
                            <th
                              className="text-right pb-2 pr-4"
                              title={mode === 'return' ? `Return over ${timeframe}` : 'Current market value'}
                            >
                              {mode === 'return' ? `Return ${timeframe}` : 'Current Value'}
                            </th>
                            <th className="text-right pb-2 pr-4 text-muted-foreground">Type</th>
                            <th className="text-right pb-2 pr-4">Qty</th>
                            <th className="text-right pb-2 pr-4">Cost</th>
                            <th className="text-right pb-2">Value</th>
                            <th className="text-right pb-2">Gain / loss</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pos.map((p) => {
                            const active = p.id === selectedId
                            const quote = quotes.get(p.ticker || p.name)
                            const tfReturn = timeframeReturns.get(p.ticker || p.name) ?? null
                            return (
                              <HoldingItem
                                key={p.id}
                                p={p}
                                quote={quote}
                                timeframeReturnPct={tfReturn}
                                mode={mode}
                                timeframe={timeframe}
                                active={active}
                                onSelect={handleSelect}
                              />
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </section>

          {/* Investment transactions */}
          <Card className="ob-card-surface py-5">
            <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <TrendingDown className="size-3.5 text-[#f7c66d] shrink-0" />
                <div className="min-w-0">
                  <CardTitle className="text-sm font-medium text-foreground">Recent investment activity</CardTitle>
                  <CardDescription className="text-xs">Buys, sells, dividends and fees</CardDescription>
                </div>
              </div>
              {investmentTxs.length === 0 ? null : (
                <span className="text-xs text-muted-foreground">{investmentTxs.length} transaction{investmentTxs.length === 1 ? '' : 's'}</span>
              )}
            </CardHeader>
            <CardContent className="px-5">
              {investmentTxs.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-8">No investment transactions yet.</p>
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {investmentTxs
                    .slice()
                    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
                    .slice(0, 25)
                    .map((t) => {
                      const isIn = t.amount > 0
                      const acct = accounts.find((a) => a.id === t.accountId)
                      return (
                        <li key={t.id} className="flex items-center justify-between gap-3 px-2 py-2.5 rounded-xl transition-colors hover:bg-white/[0.03] flex-wrap sm:flex-nowrap">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-white/92 truncate">{t.merchant || t.name}</div>
                            <div className="text-xs text-muted-foreground truncate mt-0.5">
                              {[t.date, acct?.name, t.pending ? 'Pending' : ''].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <span className={`num font-semibold text-right shrink-0 ${isIn ? 'text-[#3ddc7a]' : 'text-white/92'}`}>
                            {isIn ? '+' : '−'}<MaskedValue value={Math.abs(t.amount)} />
                          </span>
                          <Badge
                            variant="outline"
                            className="border-white/10 bg-white/[0.035] text-white/65 font-normal text-[0.7rem] shrink-0"
                          >
                            {isIn ? 'Credit' : 'Debit'}
                          </Badge>
                        </li>
                      )
                    })}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </motion.div>
  )
}
