import { useEffect, useMemo, useRef, useState } from 'react'
import { createChart, BaselineSeries, LineStyle } from 'lightweight-charts'
import { Clock, ChevronDown, Landmark } from 'lucide-react'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/obsidian/card'

type PricePoint = { t: number; price: number }

const TIMEFRAMES: Array<{ id: string; label: string }> = [
  { id: '1D', label: '1D' },
  { id: '1W', label: '1W' },
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: 'YTD', label: 'YTD' },
  { id: '1Y', label: '1Y' },
  { id: '5Y', label: '5Y' },
  { id: '10Y', label: '10Y' },
]

function fmtPrice(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '—'
}

function fmtDelta(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}`
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`
}

type PriceChartProps = {
  points: PricePoint[]
  range: string
  rangeLabel: string
  currency: string
  marketState: string
  regularMarketPrice: number | null
  previousClose: number | null
  avgBuyPrice?: number | null
  onRangeChange?: (range: string) => void
}

export function PriceChart({
  points,
  range,
  rangeLabel,
  currency,
  marketState,
  previousClose,
  avgBuyPrice,
  onRangeChange,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<any>(null)
  const seriesRef = useRef<any>(null)
  const baselineRef = useRef<number | null>(null)
  const [scrubbed, setScrubbed] = useState<{ price: number; ts: number; dollars: number; pct: number } | null>(null)

  const sorted = useMemo(() => [...points].sort((a, b) => a.t - b.t), [points])
  const hasData = sorted.length > 0
  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  const baseline = useMemo(() => {
    if (!hasData) return null
    return range === '1D' && previousClose != null ? previousClose : first.price
  }, [hasData, range, previousClose, first])

  const isPositive = hasData ? last.price - (baseline ?? first.price) >= 0 : true
  const lineColor = isPositive ? '#3ddc7a' : '#f07a6a'

  const marketOpen = marketState === 'REGULAR'
  const marketText =
    marketState === 'CRYPTO' ? '24/7' : marketOpen ? 'Markets open' : 'Markets closed'

  const showAvg = avgBuyPrice != null && Number.isFinite(avgBuyPrice) && avgBuyPrice > 0

  useEffect(() => {
    const el = containerRef.current
    if (!el || !hasData) return
    // Investment chart sizing: the container fills its parent width (width: 100%) and uses a
    // responsive height — 500px on desktop, 300px on mobile — set via the .price-chart CSS
    // class (media query in src/style.css). lightweight-charts needs explicit pixel dimensions for
    // its canvas, so we read clientWidth/clientHeight at init and keep them in sync below with a
    // ResizeObserver instead of hard-coding fixed width/height constraints.
    const chart = createChart(el, {
      layout: { background: { type: 'solid' as any, color: '#0d0e11' }, textColor: '#e6e6e6' },
      width: el.clientWidth || 500,
      height: el.clientHeight || 500,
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
      sorted.map((p) => ({ time: Math.round(p.t / 1000) as any, value: p.price })),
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
        const price = Number(point.value)
        const dollars = price - baseline
        const pct = baseline ? (dollars / baseline) * 100 : 0
        const ts = (point.time ?? 0) * 1000
        setScrubbed({ price, ts, dollars, pct })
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
          chart.applyOptions({ width: w, height: Math.max(220, h) })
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
      sorted.map((p) => ({ time: Math.round(p.t / 1000) as any, value: p.price })),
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
          price: last.price,
          ts: last.t,
          dollars: last.price - (baseline ?? last.price),
          pct: baseline ? ((last.price - baseline) / baseline) * 100 : 0,
        }
      : null)

  if (!hasData || !active) {
    return (
      <Card className="ob-card-surface py-6">
        <CardContent className="px-5">
          <CardTitle className="text-sm font-medium text-foreground">Price chart</CardTitle>
          <p className="text-xs text-muted-foreground">No market data available for this symbol.</p>
        </CardContent>
      </Card>
    )
  }

  const price = active.price
  const tone = active.dollars >= 0 ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'

  return (
    <Card className="ob-card-surface overflow-hidden">
      <CardHeader className="px-5 pt-4 pb-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-semibold tracking-[-0.02em] text-foreground tabular-nums">{fmtPrice(price)}</span>
            <span className="text-xs text-muted-foreground">{currency}</span>
          </div>
          <div className={`text-sm font-medium ${tone}`}>
            {fmtDelta(active.dollars)} ({fmtPct(active.pct)} {rangeLabel})
          </div>
          {showAvg && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Landmark className="size-3.5 shrink-0" />
              <span>Avg buy {fmtPrice(avgBuyPrice)}</span>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="pb-3">
        <div ref={containerRef} className="w-full price-chart" />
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
            <span className={`text-[0.7rem] font-medium ${marketOpen ? 'text-[#3ddc7a]' : 'text-muted-foreground'}`}>
              {marketOpen ? <Clock className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0 text-[#f2b54a]" />}
            </span>
            <span className="text-white/70">{marketText}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
