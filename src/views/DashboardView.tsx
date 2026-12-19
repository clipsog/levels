import { useMemo, useState, useEffect, useRef } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Clock, Landmark, Plus, RefreshCw } from 'lucide-react'
import { motion } from 'motion/react'
import { syncPlaid } from '@/banks'
import { buildNetWorthSeries, type NetWorthPoint, selectLiveNetWorthHistory } from '@/banks'
import { aggregateBalances } from '@/utils/aggregateBalances'
import { round } from '@/format'
import { investmentsTotal, selectCashAccounts, selectInvestmentAccounts, selectDebtAccounts, selectCryptoAccounts } from '@/calc'
import { Badge } from '@/components/obsidian/badge'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/obsidian/empty'
import { Spinner } from '@/components/obsidian/spinner'
import { AssetPieChart } from '@/components/Dashboard/AssetPieChart'
import { AccountSummaryCards } from '@/components/AccountSummaryCards'
import { MaskedValue } from '@/components/MaskedValue'
import { NetWorthChart } from '@/components/NetWorthChart'
import { useHoldingsQuotes } from '@/components/holdings/useHoldingsQuotes'
import { ago, instShort, linked } from '@/linked'
import { s, selectUpcomingBills, selectTotalRecurring } from '@/store'

type DashboardViewProps = {
  onOpenAccounts: () => void
  onOpenInvestments: () => void
  onOpenBitcoin: () => void
  onManageConnections: () => void
}

export function DashboardView({ onOpenAccounts, onManageConnections }: DashboardViewProps) {
  const l = linked()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [nwRange, setNwRange] = useState<string>('1Y')
  const [nwPoints, setNwPoints] = useState<NetWorthPoint[]>([])
  const [nwRangeLabel, setNwRangeLabel] = useState<string>('past year')
  const [nwLoading, setNwLoading] = useState(false)

  const chartPointsRef = useRef<NetWorthPoint[]>([])
  const lastChartUpdate = useRef(0)
  const [chartPoints, setChartPoints] = useState<NetWorthPoint[]>([])

  const accounts = useMemo(() => (l ? l.accounts : []), [l])
  const transactions = useMemo(() => (l ? l.transactions : []), [l])
  const linkedHoldings = useMemo(() => (l ? l.holdings : []), [l])
  const manualHoldings = useMemo(() => s().investing.holdings, [s()])
  // Fetch live quotes for both linked (broker) and manual holdings so
  // investmentsTotal() can read live prices for every holding via the
  // priceProvider cache. Duplicates are collapsed inside the hook.
  const allQuoteHoldings = useMemo(
    () => [...linkedHoldings, ...manualHoldings],
    [linkedHoldings, manualHoldings],
  )
  const { quotes, refresh: refreshQuotes, loading: quotesLoading } = useHoldingsQuotes(allQuoteHoldings)

  const cashAccounts = accounts.filter((a) => a.class === 'cash')
  const liabilityAccounts = accounts.filter((a) => a.class === 'liability')

  const cashTotal = cashAccounts.reduce((sum, a) => sum + a.balance, 0)
  const debtTotal = liabilityAccounts.reduce((sum, a) => sum + a.balance, 0)

  const currency = (cashAccounts[0]?.currency || 'CAD')

  const recentTxs = useMemo(() => {
    return [...transactions]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, 5)
  }, [transactions])

  const institutions = useMemo(() => (l ? l.institutions : []), [l])
  const plaidInstitutions = institutions.filter((i) => i.institutionId === 'plaid' || i.id === 'plaid')

  useEffect(() => {
    let cancelled = false
    setNwLoading(true)
    async function load() {
      if (!l) {
        setNwLoading(false)
        return
      }
      try {
        const res = await buildNetWorthSeries({
          history: l.history ?? [],
          holdings: (l.holdings ?? []).map((h) => ({ ticker: h.ticker, qty: h.qty })),
          cash: cashTotal,
          debt: debtTotal,
          range: nwRange,
        })
        if (!cancelled) {
          setNwPoints(res.points ?? [])
          setNwRangeLabel(res.rangeLabel)
        }
      } catch {
        if (!cancelled) setNwPoints([])
      } finally {
        if (!cancelled) setNwLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [l, cashTotal, debtTotal, nwRange])

  // Build live net-worth points: historical snapshots + live latest value,
  // debounced to at most once per second to avoid chart thrashing on price polls.
  useEffect(() => {
    if (!l || nwPoints.length === 0) return
    const now = Date.now()
    const live = selectLiveNetWorthHistory({
      history: nwPoints,
      holdings: l.holdings.map((h) => ({ ticker: h.ticker, qty: h.qty })),
      cash: cashTotal,
      debt: debtTotal,
      quotes: new Map([...quotes.entries()].map(([sym, q]) => [sym, { currentPrice: q.currentPrice }])),
      now,
    })
    const elapsed = now - lastChartUpdate.current
    if (elapsed >= 1000) {
      lastChartUpdate.current = now
      chartPointsRef.current = live
      setChartPoints(live)
    } else {
      const id = setTimeout(() => {
        lastChartUpdate.current = Date.now()
        chartPointsRef.current = live
        setChartPoints(live)
      }, 1000 - elapsed)
      return () => clearTimeout(id)
    }
  }, [nwPoints, l, cashTotal, debtTotal, quotes])

  // Live investments value using live market prices for each holding,
  // matching selectLiveNetWorthHistory in src/banks.ts so both charts
  // share one source. investmentsTotal() reads live prices from the
  // priceProvider cache (populated by useHoldingsQuotes).
  const liveInvestments = useMemo(() => {
    // quotes is a dependency so this recomputes when live prices refresh.
    void quotes
    return round(investmentsTotal(s()))
  }, [l, quotes, s()])

  const aggregated = useMemo(() => aggregateBalances({
    cash: cashTotal,
    investments: liveInvestments,
    debt: debtTotal,
    crypto: round(s().bitcoin.wallets.reduce((sum, w) => sum + (w.snapshot?.balance.total ?? 0), 0)),
  }), [cashTotal, liveInvestments, debtTotal, s()])

  const accountCategories = useMemo(() => ({
    Cash: selectCashAccounts(s()),
    Investments: selectInvestmentAccounts(s()),
    'Credit/Debts': selectDebtAccounts(s()),
    BTC: selectCryptoAccounts(s()),
  }), [s()])

  async function onSyncNow() {
    setBusy(true)
    setMsg('')
    try {
      await syncPlaid()
      setMsg('Synced.')
    } catch (err: any) {
      setMsg(err?.message || 'Sync failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <motion.div
      key="dashboard-view"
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
            Dashboard
          </h1>
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
            <span>Read-only bank connection</span>
            <SyncBadge />
          </div>
        </div>
        <div className="flex items-center gap-2">
          {msg ? <p className={`text-xs ${/^(Synced\.)/.test(msg) ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>{msg}</p> : null}
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={onSyncNow}
            className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_14px_-4px_rgba(59,130,246,0.5)]"
          >
            {busy ? <Spinner className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            <span className="ml-1">Sync now</span>
          </Button>
        </div>
      </header>

      {/* Hero: Net worth */}
      <section aria-label="Net worth" className="overflow-hidden">
        <Card className="ob-card-surface">
          <CardContent className="px-0 py-0">
            <div className="px-5 pt-4">
              <NetWorthChart
                points={chartPoints}
                range={nwRange}
                rangeLabel={nwRangeLabel}
                currency={currency}
                total={aggregated.total}
                onRangeChange={setNwRange}
                onRefresh={refreshQuotes}
                refreshing={quotesLoading}
              />
              {nwLoading && chartPoints.length === 0 && (
                <div className="mt-4 px-5 text-xs text-muted-foreground text-center">
                  Loading net worth…
                </div>
              )}
              {!nwLoading && chartPoints.length === 0 && l && (
                <div className="mt-4 px-5 text-xs text-muted-foreground text-center">
                  Sync to build your net-worth history.
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Upcoming bills widget */}
      <section aria-label="Upcoming bills" className="overflow-hidden">
        <Card className="ob-card-surface">
          <CardContent className="px-0 py-0">
            <div className="px-5 pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-medium text-foreground">Upcoming bills</CardTitle>
                  <CardDescription className="text-xs">Recurring bills due in the next 30 days</CardDescription>
                </div>
                <div className="text-right tabular-nums text-xs font-semibold text-foreground">
                  {new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(selectTotalRecurring())}
                </div>
              </div>
              <div className="mt-3 space-y-1.5">
                {selectUpcomingBills(30).length > 0 ? (
                  selectUpcomingBills(30).map((b) => (
                    <div key={b.id} className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] cursor-default group">
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">{b.name}</div>
                          <div className="text-[0.65rem] text-muted-foreground">{b.nextDue} &bull; {b.frequency}</div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums text-xs">
                        {new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(b.amount)}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-xs text-muted-foreground text-center py-4">No upcoming bills.</div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Middle row: pie chart + account summary cards */}
      <section aria-label="Assets" className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5">
          <Card className="ob-card-surface">
            <CardContent className="px-5 pb-4">
              <AssetPieChart
                breakdown={[
                  { name: 'Cash', value: aggregated.Cash },
                  { name: 'Investments', value: aggregated.Investments },
                  { name: 'Debt', value: aggregated.Debt },
                  { name: 'Crypto', value: aggregated.Crypto },
                ]}
                total={aggregated.total}
                subCategories={new Map(
                  Object.entries(accountCategories).map(([cat, accounts]) => [
                    cat,
                    accounts.map((a) => ({ name: a.name, value: a.balance })),
                  ]),
                )}
              />
            </CardContent>
          </Card>
        </div>
        <div className="lg:col-span-7">
          <AccountSummaryCards categories={accountCategories} />
        </div>
      </section>

      {/* Bottom row: recent activity + connected institutions */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="ob-card-surface py-4 gap-3">
          <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Landmark className="size-3.5 text-[#4c9bff] shrink-0" />
              <div className="min-w-0">
                <CardTitle className="text-sm font-medium text-foreground">Recent activity</CardTitle>
                <CardDescription className="text-xs">Latest transactions</CardDescription>
              </div>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={onOpenAccounts} className="shrink-0">
              <ArrowRight className="size-3.5" /> View all
            </Button>
          </CardHeader>
          <CardContent className="px-5">
            {recentTxs.length === 0 ? (
              <Empty className="border border-dashed border-white/10 py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="bg-white/[0.06] text-foreground">
                    <Landmark className="size-5" />
                  </EmptyMedia>
                  <EmptyTitle>No recent activity</EmptyTitle>
                  <EmptyDescription>Sync your bank to see recent transactions here.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="divide-y divide-white/[0.05]">
                {recentTxs.map((t) => {
                  const acct = accounts.find((a) => a.id === t.accountId)
                  const isIn = t.amount > 0
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-2 py-2.5 rounded-xl transition-colors hover:bg-white/[0.03] flex-wrap sm:flex-nowrap">
                      <span
                        aria-hidden="true"
                        className={`grid place-items-center size-7 rounded-[9px] shrink-0 ${
                          isIn ? 'bg-[#2ecc71]/12 text-[#3ddc7a]' : 'bg-white/[0.055] text-muted-foreground'
                        }`}
                      >
                        {isIn ? <ArrowDownLeft className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1 basis-[55%] sm:basis-auto">
                        <div className="text-sm font-medium text-white/92 truncate">{t.merchant || t.name}</div>
                        <div className="text-xs text-muted-foreground truncate mt-0.5">
                          {[dateText(t.date), acct?.name, t.pending ? 'Pending' : ''].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <span className={`num shrink-0 text-right font-semibold text-[0.85rem] ${
                        isIn ? 'text-[#3ddc7a]' : 'text-white/92'
                      }`}>
                        {isIn ? '+' : ''}<MaskedValue value={Math.abs(t.amount)} />
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="ob-card-surface py-4">
          <CardContent className="px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Landmark className="size-3.5 text-[#4c9bff] shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  {institutions.length} connected institution{institutions.length === 1 ? '' : 's'}
                  {plaidInstitutions.length > 0 ? ` · ${plaidInstitutions.length} via Plaid` : ''}
                </div>
                <div className="text-xs text-muted-foreground">
                  {institutions.map((i) => instShort(i.name)).join(', ') || 'None yet'}
                </div>
              </div>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={onManageConnections} className="shrink-0">
              <Plus className="size-3.5" /> Manage connections
            </Button>
          </CardContent>
        </Card>
      </section>
    </motion.div>
  )
}

function SyncBadge() {
  const l = linked()
  if (!l) {
    return (
      <Badge variant="secondary" className="bg-white/[0.06] text-muted-foreground border-white/[0.07] gap-1.5">
        <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
        Not synced yet
      </Badge>
    )
  }
  const stale = Date.now() - Date.parse(l.syncedAt) > 2 * 86_400_000
  return (
    <details className="relative group">
      <summary
        className={`list-none cursor-pointer inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border transition-colors ${
          stale
            ? 'bg-[#f2b54a]/12 text-[#f2b54a] border-[#f2b54a]/25'
            : 'bg-[#2ecc71]/12 text-[#3ddc7a] border-[#3ddc7a]/25'
        }`}
      >
        <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
        Synced {ago(l.syncedAt)}
      </summary>
      <div className="absolute left-0 top-[calc(100%+8px)] z-30 w-[min(320px,84vw)] rounded-xl bg-[#1b1c1f] border border-white/12 p-3.5 text-xs text-white/70 shadow-[0_18px_40px_-10px_rgba(0,0,0,0.8)] space-y-1.5">
        <div className="font-semibold text-foreground">
          Last synced {new Date(l.syncedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}
        </div>
        <p>
          Balances and transactions come from your read-only{' '}
          {l.institutions.map((i) => i.name.replace(/\s*-\s*Personal$/i, '')).join(', ')} connections. You sign in on
          each bank&apos;s own page; Levels never stores your password and can&apos;t move money.
        </p>
      </div>
    </details>
  )
}

function dateText(date: string): string {
  return new Date(date).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
}
