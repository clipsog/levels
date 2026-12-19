import { useEffect, useMemo, useRef, useState } from 'react'
import { createChart, BaselineSeries, LineStyle } from 'lightweight-charts'
import { Activity, Clock, RefreshCw } from 'lucide-react'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/obsidian/card'
import { MaskedValue } from '@/components/MaskedValue'

type NetWorthPoint = { t: number; netWorth: number }

/** Net-worth line chart. The `points` prop is supplied by DashboardView, which
 * now builds the series from historical snapshots plus the current live
 * net-worth value (cash + live market value of holdings − debt) as the latest
 * point, via selectLiveNetWorthHistory in src/banks.ts. */
const TIMEFRAMES: Array<{ id: string; label: string }> = [
  { id: '1W', label: '1W' },
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: 'YTD', label: 'YTD' },
  { id: '1Y', label: '1Y' },
  { id: 'ALL', label: 'ALL' },
]

function fmtDelta(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}`
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`
}

type NetWorthChartProps = {
  points: NetWorthPoint[]
  range: string
  rangeLabel: string
  currency: string
  total?: number
  onRangeChange?: (range: string) => void
  onRefresh?: () => void
  refreshing?: boolean
}

export function NetWorthChart({ points, range, rangeLabel, currency, total, onRangeChange, onRefresh, refreshing }: NetWorthChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<any>(null)
  const seriesRef = useRef<any>(null)
  const baselineRef = useRef<number | null>(null)
  const [scrubbed, setScrubbed] = useState<{ netWorth: number; ts: number; dollars: number; pct: number } | null>(null)

  const sorted = useMemo(() => [...points].sort((a, b) => a.t - b.t), [points])
  const hasData = sorted.length > 0
  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  const baseline = useMemo(() => (hasData ? first.netWorth : null), [hasData, first])

  const isPositive = hasData ? last.netWorth - (baseline ?? last.netWorth) >= 0 : true
  const lineColor = isPositive ? '#3ddc7a' : '#f07a6a'

  useEffect(() => {
    const el = containerRef.current
    if (!el || !hasData) return
    // Dashboard chart sizing: the container fills its parent width (width: 100%) and uses a
    // responsive height — 400px on desktop, 250px on mobile — set via the .dashboard-chart CSS
    // class (media query in src/style.css). lightweight-charts needs explicit pixel dimensions for
    // its canvas, so we read clientWidth/clientHeight at init and keep them in sync below with a
    // ResizeObserver instead of hard-coding fixed width/height constraints.
    const chart = createChart(el, {
      layout: { background: { type: 'solid' as any, color: '#0d0e11' }, textColor: '#e6e6e6' },
      width: el.clientWidth || 400,
      height: el.clientHeight || 400,
      autoSize: false,
      leftPriceScale: { visible: false },
      rightPriceScale: {
        visible: true,
        borderColor: 'rgba(255,255,255,0.06)',
        scaleMargins: { top: 0.25, bottom: 0.25 },
      },
      timeScale: { visible: false, borderColor: 'rgba(255,255,255,0.06)' },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: { mode: 1 as any, vertLine: { visible: false }, horzLine: { visible: false } },
    } as any)

    const series = chart.addSeries(BaselineSeries, {
      baseValue: { type: 'price', price: baseline ?? 0 },
      relativeGradient: true,
      topFillColor1: 'rgba(61, 220, 122, 0.18)',
      topFillColor2: 'rgba(61, 220, 122, 0.0)',
      topLineColor: lineColor,
      bottomFillColor1: 'rgba(240, 122, 106, 0.18)',
      bottomFillColor2: 'rgba(240, 122, 106, 0.0)',
      bottomLineColor: lineColor,
      lineWidth: 2,
      lineStyle: LineStyle.Solid as any,
      lineVisible: true,
      crosshairMarkerVisible: false,
      lastPriceVisible: false,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    } as any)

    series.setData(
      sorted.map((p) => ({ time: Math.round(p.t / 1000) as any, value: p.netWorth })),
    )

    series.createPriceLine({
      price: baseline ?? 0,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed as any,
      priceLineColor: 'rgba(255,255,255,0.12)',
    } as any)

    chart.timeScale().fitContent()

    const handler = (param: any) => {
      const point = param.seriesData?.get(series) as { value?: number; time?: number } | undefined
      if (point && point.value != null && baseline != null) {
        const netWorth = Number(point.value)
        const dollars = netWorth - baseline
        const pct = baseline ? (dollars / baseline) * 100 : 0
        const ts = (point.time ?? 0) * 1000
        setScrubbed({ netWorth, ts, dollars, pct })
      } else {
        setScrubbed(null)
      }
    }
    chart.subscribeCrosshairMove(handler)
    chartRef.current = chart
    seriesRef.current = series
    baselineRef.current = baseline ?? null

    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const { width: w, height: h } = e.contentRect
        if (w > 0 && h > 0) {
          chart.applyOptions({ width: w, height: Math.max(240, h) })
        }
      }
    })
    ro.observe(el)

    return () => {
      chart.unsubscribeCrosshairMove(handler)
      chart.remove()
      ro.disconnect()
      chartRef.current = null
      seriesRef.current = null
      baselineRef.current = null
    }
  }, [hasData, baseline, lineColor])

  useEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series || !hasData) return
    series.setData(
      sorted.map((p) => ({ time: Math.round(p.t / 1000) as any, value: p.netWorth })),
    )
    series.applyOptions({ baseValue: { type: 'price', price: baseline ?? 0 } } as any)
    baselineRef.current = baseline ?? null
    chart.timeScale().fitContent()
    setScrubbed(null)
  }, [sorted, hasData, baseline])

  const active =
    scrubbed ??
    (hasData
      ? {
          netWorth: last.netWorth,
          ts: last.t,
          dollars: last.netWorth - (baseline ?? last.netWorth),
          pct: baseline ? ((last.netWorth - baseline) / baseline) * 100 : 0,
        }
      : null)

  if (!hasData || !active) {
    return (
      <Card className="ob-card-surface py-6">
        <CardContent className="px-5">
          <CardTitle className="text-sm font-medium text-foreground">Net worth</CardTitle>
          <p className="text-xs text-muted-foreground">Not enough data to draw a net-worth chart yet.</p>
        </CardContent>
      </Card>
    )
  }

  const tone = active.dollars >= 0 ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'

  return (
    <Card className="ob-card-surface overflow-hidden">
      <CardHeader className="px-5 pt-4 pb-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-1.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-semibold tracking-[-0.02em] text-foreground tabular-nums"><MaskedValue value={total ?? active.netWorth} /></span>
              <span className="text-xs text-muted-foreground">{currency}</span>
            </div>
            {onRefresh && (
              // Manual refresh: fetches latest market prices so the chart's
              // latest point (and the net-worth header value) update instantly
              // without waiting for the automatic 30s price poll.
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={refreshing}
                onClick={() => void onRefresh()}
                aria-label="Refresh now – fetch latest prices"
                title="Refresh now – fetch latest prices"
                className="rounded-lg text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:pointer-events-none"
              >
                {refreshing ? <Activity className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              </Button>
            )}
          </div>
          <div className={`text-sm font-medium ${tone}`}>
            {fmtDelta(active.dollars)} ({fmtPct(active.pct)} {rangeLabel})
          </div>
        </div>
      </CardHeader>

      <CardContent className="pb-3">
        <div ref={containerRef} className="w-full dashboard-chart" />
        <div className="mt-3 flex flex-row items-center justify-between gap-3 px-2">
          <div className="flex flex-wrap gap-1">
            {TIMEFRAMES.map((tf) => {
              const activeTf = range === tf.id
              return (
                <Button
                  key={tf.id}
                  type="button"
                  size="sm"
                  variant={activeTf ? 'default' : 'outline'}
                  onClick={() => void onRangeChange?.(tf.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs shrink-0 ${
                    activeTf
                      ? 'bg-white/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                      : 'text-white/60 hover:text-foreground hover:bg-white/[0.06]'
                  }`}
                >
                  {tf.label}
                </Button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[0.7rem] font-medium text-[#3ddc7a]">
              <Clock className="size-3.5 shrink-0" />
            </span>
            <span className="text-white/70">Net worth</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
