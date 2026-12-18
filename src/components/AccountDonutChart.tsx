import { useMemo, useRef, useState } from 'react'
import { Landmark } from 'lucide-react'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { MaskedValue } from '@/components/MaskedValue'
import { privacyMode, maskedMoney } from '@/store'

const PALETTE = ['#3ddc7a', '#4c9bff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6', '#94a3b8', '#60a5fa']

type DonutSlice = {
  id: string
  label: string
  sub: string
  value: number
  color: string
  kind?: 'cash' | 'investment' | 'liability' | 'crypto'
}

type AccountDonutChartProps = {
  accountSlices: DonutSlice[]
  categorySlices: DonutSlice[]
  total: number
  onSelect?: (slice: DonutSlice) => void
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n * 10) / 10)}%`
}

function donutPath(cx: number, cy: number, outerR: number, innerR: number, startDeg: number, endDeg: number): string {
  const s = ((startDeg - 90) * Math.PI) / 180
  const e = ((endDeg - 90) * Math.PI) / 180
  const large = endDeg - startDeg > 180 ? 1 : 0
  const o1x = cx + outerR * Math.cos(s)
  const o1y = cy + outerR * Math.sin(s)
  const o2x = cx + outerR * Math.cos(e)
  const o2y = cy + outerR * Math.sin(e)
  const i2x = cx + innerR * Math.cos(e)
  const i2y = cy + innerR * Math.sin(e)
  const i1x = cx + innerR * Math.cos(s)
  const i1y = cy + innerR * Math.sin(s)
  return `M${o1x},${o1y} A${outerR},${outerR} 0 ${large} 1 ${o2x},${o2y} L${i2x},${i2y} A${innerR},${innerR} 0 ${large} 0 ${i1x},${i1y} Z`
}

export function AccountDonutChart({ accountSlices, categorySlices, total, onSelect }: AccountDonutChartProps) {
  const [mode, setMode] = useState<'account' | 'category'>('account')
  const [hovered, setHovered] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const slices = useMemo(() => (mode === 'account' ? accountSlices : categorySlices), [mode, accountSlices, categorySlices])
  const sorted = useMemo(
    () => [...slices].sort((a, b) => b.value - a.value),
    [slices],
  )
  const hasData = sorted.length > 0 && total > 0

  const positiveTotal = sorted.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  const denom = positiveTotal > 0 ? positiveTotal : total

  const angleFor = (value: number) => (value / denom) * 360

  const svgSize = useMemo(() => {
    if (!svgRef.current) return 260
    const rect = svgRef.current.getBoundingClientRect()
    return Math.min(rect.width || 260, rect.height || 260) - 40
  }, [])

  const centerX = svgSize / 2
  const centerY = svgSize / 2
  const outerR = Math.max(60, svgSize * 0.42)
  const innerR = outerR * 0.5

  return (
    <Card className="ob-card-surface overflow-hidden">
      <CardHeader className="px-5 pt-4 pb-3 flex flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Landmark className="size-3.5 text-[#4c9bff] shrink-0" />
          <div className="min-w-0">
            <CardTitle className="text-sm font-medium text-foreground">Asset mix</CardTitle>
            <CardDescription className="text-xs">By account · by category</CardDescription>
          </div>
        </div>
        <div className="inline-flex items-center rounded-xl border border-white/[0.08] bg-white/[0.03] px-0.5">
          <Button
            type="button"
            size="sm"
            variant={mode === 'account' ? 'default' : 'outline'}
            onClick={() => setMode('account')}
            className="rounded-md px-3 py-1.5 text-xs shrink-0 text-foreground"
            aria-label="By account"
          >
            By account
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'category' ? 'default' : 'outline'}
            onClick={() => setMode('category')}
            className="rounded-md px-3 py-1.5 text-xs shrink-0 text-foreground"
            aria-label="By category"
          >
            By category
          </Button>
        </div>
      </CardHeader>

      <CardContent className="px-5 pb-4">
        <div className="flex flex-col lg:flex-row items-center gap-6">
          {/* Donut */}
          <div className="relative w-full lg:w-[300px] lg:h-[300px] shrink-0">
            <svg
              ref={svgRef}
              className="w-full block"
              width={svgSize}
              height={svgSize}
              viewBox={`0 0 ${svgSize} ${svgSize}`}
              onMouseLeave={() => setHovered(null)}
              onMouseMove={(e) => {
                if (!hasData || !svgRef.current) return
                const rect = svgRef.current.getBoundingClientRect()
                const x = e.clientX - rect.left - centerX
                const y = e.clientY - rect.top - centerY
                const dist = Math.hypot(x, y)
                if (dist < innerR || dist > outerR) {
                  setHovered(null)
                  return
                }
                let angle = (Math.atan2(y, x) * 180) / Math.PI + 90
                if (angle < 0) angle += 360
                let cum = 0
                let hit: string | null = null
                for (const s of sorted) {
                  const v = Math.max(0, s.value)
                  if (v <= 0) continue
                  const a = angleFor(v)
                  if (angle >= cum && angle < cum + a) {
                    hit = s.id
                    break
                  }
                  cum += a
                }
                setHovered(hit)
              }}
            >
              {sorted.map((slice, i) => {
                const color = slice.color || PALETTE[i % PALETTE.length]
                const isHovered = hovered === slice.id
                let cumStart = -90
                for (let k = 0; k < i; k += 1) {
                  const v = Math.max(0, sorted[k].value)
                  if (v > 0) cumStart += angleFor(v)
                }
                const v = Math.max(0, slice.value)
                const a = v > 0 ? angleFor(v) : 0
                if (a <= 0) return null
                const cumEnd = cumStart + a
                const opacity = isHovered ? 1 : hasData && hovered != null ? 0.35 : 1
                return (
                  <path
                    key={slice.id}
                    d={donutPath(centerX, centerY, outerR, innerR, cumStart, cumEnd)}
                    fill={color}
                    stroke="#0d0e11"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    style={{ opacity, transition: 'opacity 0.2s ease' }}
                    onMouseEnter={() => setHovered(slice.id)}
                    onMouseLeave={() => setHovered(null)}
                  />
                )
              })}
              {/* Center readout */}
              <text
                x={centerX}
                y={centerY - 6}
                textAnchor="middle"
                className="text-[0.8rem] font-semibold leading-none text-foreground"
              >
                {hovered ? sorted.find((s) => s.id === hovered)?.label : 'Total assets'}
              </text>
              <text
                x={centerX}
                y={centerY + 12}
                textAnchor="middle"
                className="tabular-nums text-2xl font-semibold leading-none text-foreground"
              >
                {hovered
                  ? privacyMode()
                    ? '••••'
                    : maskedMoney(sorted.find((s) => s.id === hovered)?.value ?? 0)
                  : privacyMode()
                    ? '••••'
                    : maskedMoney(total)}
              </text>
              {hovered && (
                <text
                  x={centerX}
                  y={centerY + 30}
                  textAnchor="middle"
                  className="text-[0.72rem] leading-none text-muted-foreground"
                >
                  {fmtPct(((sorted.find((s) => s.id === hovered)?.value ?? 0) / denom) * 100)}
                </text>
              )}
            </svg>
          </div>

          {/* Legend */}
          <div className="flex-1 min-w-0 space-y-2">
            {sorted.map((slice, i) => {
              const color = slice.color || PALETTE[i % PALETTE.length]
              const isHovered = hovered === slice.id
              const pct = denom > 0 ? (Math.max(0, slice.value) / denom) * 100 : 0
              return (
                <div
                  key={slice.id}
                  className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                    isHovered ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
                  }`}
                  onMouseEnter={() => setHovered(slice.id)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => void onSelect?.(slice)}
                >
                  <span className="grid place-items-center size-3 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1">
                      <span className={`text-sm font-medium truncate ${isHovered ? 'text-foreground' : 'text-white/90'}`}>{slice.label}</span>
                      <span className="text-xs text-muted-foreground">{slice.sub}</span>
                    </div>
                  </div>
                  <div className="text-right hidden sm:block">
                    <div className={`num text-sm font-semibold ${isHovered ? 'text-foreground' : 'text-white/80'} tabular-nums`}>
                      <MaskedValue value={Math.max(0, slice.value)} />
                    </div>
                    <div className={`text-[0.72rem] ${isHovered ? 'text-foreground' : 'text-white/60'}`}>{fmtPct(pct)}</div>
                  </div>
                </div>
              )
            })}
            {sorted.length === 0 && (
              <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                No assets to display yet.
              </div>
            )}
          </div>
        </div>

        {!hasData && (
          <div className="mt-4 text-xs text-muted-foreground text-center">
            Sync your bank to see your asset mix.
          </div>
        )}
      </CardContent>
    </Card>
  )
}
