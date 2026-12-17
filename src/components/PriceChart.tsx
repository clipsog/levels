import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

// Binary search for the index of the point nearest to time `t` (points sorted asc by t).
function nearestIndex(points: PricePoint[], t: number): number {
  let lo = 0
  let hi = points.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t === t) return mid
    if (points[mid].t < t) lo = mid + 1
    else hi = mid - 1
  }
  if (lo <= 0) return 0
  if (lo >= points.length) return points.length - 1
  return Math.abs(points[lo].t - t) < Math.abs(points[lo - 1].t - t) ? lo : lo - 1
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
  const [width, setWidth] = useState(0)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)

  // ResizeObserver for responsive width.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(e.contentRect.width)
    })
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const sorted = useMemo(() => [...points].sort((a, b) => a.t - b.t), [points])
  const hasData = sorted.length > 0
  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  const height = Math.max(220, (width || 400) * 0.42)

  const minPx = hasData ? Math.min(...sorted.map((p) => p.price)) : 0
  const maxPx = hasData ? Math.max(...sorted.map((p) => p.price)) : 0
  const pxRange = maxPx - minPx
  const yPad = pxRange > 0 ? pxRange * 0.28 : 1
  const yMin = minPx - yPad
  const yMax = maxPx + yPad

  const xFor = useCallback(
    (i: number) => {
      if (!hasData || sorted.length < 2) return (width || 400) / 2
      const span = last.t - first.t || 1
      return ((sorted[i].t - first.t) / span) * (width || 400)
    },
    [hasData, sorted, first, last, width],
  )

  const yFor = useCallback(
    (price: number) => {
      const span = yMax - yMin || 1
      return ((yMax - price) / span) * height
    },
    [yMin, yMax, height],
  )

  const pts = useMemo(
    () => (hasData ? sorted.map((p, i) => `${xFor(i)},${yFor(p.price)}`) : []),
    [hasData, sorted, xFor, yFor],
  )

  const pathD = useMemo(() => {
    if (!hasData || sorted.length < 2) return ''
    let d = `M${pts[0]} `
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = pts[i - 1].split(',').map(Number)
      const curr = pts[i].split(',').map(Number)
      const cx = (prev[0] + curr[0]) / 2
      d += `Q${prev[0]},${prev[1]} ${cx},${curr[1]} `
    }
    return d.trim()
  }, [hasData, sorted.length, pts])

  const areaD = useMemo(() => {
    if (!hasData || sorted.length < 2) return ''
    const bottomY = yFor(yMin)
    let d = `M${xFor(0)},${bottomY} L${pts[0]} `
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = pts[i - 1].split(',').map(Number)
      const curr = pts[i].split(',').map(Number)
      const cx = (prev[0] + curr[0]) / 2
      d += `Q${prev[0]},${prev[1]} ${cx},${curr[1]} `
    }
    d += ` L${xFor(sorted.length - 1)},${bottomY} Z`
    return d
  }, [hasData, sorted.length, pts, xFor, yFor, yMin])

  const isPositive = hasData ? (last.price - (range === '1D' && previousClose != null ? previousClose : first.price)) >= 0 : true
  const lineColor = isPositive ? '#3ddc7a' : '#f07a6a'
  const areaFill = isPositive ? 'url(#grad-up)' : 'url(#grad-down)'

  const active = useMemo(() => {
    if (!hasData) return null
    return hoverIndex != null ? sorted[hoverIndex] : last
  }, [sorted, hoverIndex, last, hasData])

  const baseline = useMemo(() => {
    if (!hasData) return null
    return range === '1D' && previousClose != null ? previousClose : first.price
  }, [hasData, range, previousClose, first])

  const activeDelta = useMemo(() => {
    if (!active || !baseline) return { dollars: 0, pct: 0 }
    const dollars = active.price - baseline
    const pct = baseline ? (dollars / baseline) * 100 : 0
    return { dollars, pct }
  }, [active, baseline])

  const tone = activeDelta.dollars >= 0 ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'

  const crosshairX = useMemo(() => {
    if (hoverIndex == null || !hasData) return null
    return xFor(hoverIndex)
  }, [hoverIndex, hasData, xFor])

  const handlePointer = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!hasData || !containerRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      const x = e.clientX - rect.left
      const t = first.t + (x / rect.width) * (last.t - first.t)
      setHoverIndex(nearestIndex(sorted, t))
    },
    [hasData, first, last, sorted],
  )

  const handleLeave = useCallback(() => {
    setHoverIndex(null)
  }, [])

  const marketOpen = marketState === 'REGULAR'
  const marketText =
    marketState === 'CRYPTO' ? '24/7' : marketOpen ? 'Markets open' : 'Markets closed'

  const showAvg = avgBuyPrice != null && Number.isFinite(avgBuyPrice) && avgBuyPrice > 0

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

  return (
    <Card className="ob-card-surface overflow-hidden">
      <CardHeader className="px-5 pt-4 pb-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-semibold tracking-[-0.02em] text-foreground">{fmtPrice(price)}</span>
            <span className="text-xs text-muted-foreground">{currency}</span>
          </div>
          <div className={`text-sm font-medium ${tone}`}>
            {fmtDelta(activeDelta.dollars)} ({fmtPct(activeDelta.pct)} {rangeLabel})
          </div>
          {showAvg && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Landmark className="size-3.5 shrink-0" />
              <span>Avg buy {fmtPrice(avgBuyPrice)}</span>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="px-5 pb-3">
        <div
          ref={containerRef}
          className="relative w-full touch-none select-none"
          onPointerMove={handlePointer}
          onPointerLeave={handleLeave}
          style={{ cursor: 'crosshair', touchAction: 'none' }}
        >
          <svg
            className="w-full block"
            width={width || 400}
            height={height}
            viewBox={`0 0 ${width || 400} ${height}`}
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="grad-up" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#3ddc7a" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#3ddc7a" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="grad-down" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#f07a6a" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#f07a6a" stopOpacity="0" />
              </linearGradient>
              <pattern id="dots" x="0" y="0" width="8" height="8" patternUnits="userSpaceOnUse">
                <circle cx="4" cy="4" r="0.5" fill="white" fillOpacity="0.04" />
              </pattern>
            </defs>

            {/* Area fill under the curve */}
            <path d={areaD} fill={areaFill} fillOpacity={0.5} />

            {/* Dot pattern overlay */}
            <rect x="0" y="0" width={width || 400} height={height} fill="url(#dots)" />

            {/* Dashed baseline at starting price */}
            <line
              x1={xFor(0)}
              x2={xFor(sorted.length - 1)}
              y1={yFor(first.price)}
              y2={yFor(first.price)}
              stroke="white"
              strokeOpacity="0.12"
              strokeDasharray="4 4"
              strokeWidth="1"
            />

            {/* The line */}
            <path d={pathD} fill="none" stroke={lineColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

            {/* Endpoint dot (latest) */}
            <circle
              cx={xFor(sorted.length - 1)}
              cy={yFor(last.price)}
              r="3.5"
              fill={lineColor}
              stroke="#121213"
              strokeWidth="1.5"
            />

            {/* Crosshair + active dot while scrubbing */}
            {crosshairX != null && (
              <>
                <line
                  x1={crosshairX}
                  x2={crosshairX}
                  y1={0}
                  y2={height}
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={crosshairX}
                  cy={yFor(active.price)}
                  r="4.5"
                  fill={lineColor}
                  stroke="#121213"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>
        </div>

        {/* Bottom toolbar: timeframe pills + market status */}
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
