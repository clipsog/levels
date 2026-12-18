import { useEffect, useRef, useState, useCallback } from 'react'
import * as echarts from 'echarts'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { MaskedValue } from '@/components/MaskedValue'
import { privacyMode } from '@/store'
import { getNetWorthTotal } from '@/calc'

const PALETTE = ['#3ddc7a', '#4c9bff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6', '#94a3b8', '#60a5fa']

type AssetSlice = {
  name: string
  value: number
  color?: string
}

type AssetPieChartProps = {
  breakdown: AssetSlice[]
  total: number
}

/** Asset allocation pie chart rendered with ECharts (pie-custom pattern).
 * Data source: live asset breakdown (cash, investments, debt, crypto) from
 * selectNetWorthBreakdown in src/calc.ts. The total is computed with
 * getNetWorthTotal so it always matches the line graph's latest point.
 * The chart re-renders on every breakdown change (debounced to at most once
 * per second) so it always reflects real-time net-worth values. */
export function AssetPieChart({ breakdown, total }: AssetPieChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [initialized, setInitialized] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [legendOpen, setLegendOpen] = useState(false)

  const positiveBreakdown = breakdown.filter((s) => s.value > 0)
  const denom = positiveBreakdown.reduce((sum, s) => sum + s.value, 0)

  const options = useCallback(() => {
    const colors = positiveBreakdown.map((_, i) => PALETTE[i % PALETTE.length])
    return {
      title: {
        text: privacyMode() ? '••••' : new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(Math.round(getNetWorthTotal({ Cash: total }) * 100) / 100),
        left: 'center',
        top: '15%',
        textStyle: { fontSize: 20, fontWeight: 600, color: '#f9fbff' },
      },
      tooltip: {
        trigger: 'item',
        formatter: (params: any) => {
          const name = params.name || ''
          const value = params.value ?? 0
          const pct = denom > 0 ? ((value / denom) * 100).toFixed(1) : '0'
          const formatted = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
          return `${name}<br/>${formatted} (${pct}%)`
        },
      },
      legend: {
        show: false, // Legend is rendered in HTML alongside the chart
      },
      series: [
        {
          type: 'pie',
          radius: ['40%', '70%'],
          center: ['50%', '55%'],
          avoidLabelOverlap: false,
          itemStyle: {
            borderRadius: 8,
            borderColor: '#0d0e11',
            borderWidth: 2,
          },
          label: {
            show: false,
            position: 'center',
          },
          emphasis: {
            label: {
              show: true,
              fontSize: 14,
              fontWeight: 600,
            },
          },
          labelLine: {
            show: false,
          },
          data: positiveBreakdown.map((s, i) => ({
            value: s.value,
            name: s.name,
            itemStyle: { color: s.color || colors[i] },
          })),
        },
      ],
      color: colors,
      backgroundColor: 'transparent',
    }
  }, [positiveBreakdown, total, denom, privacyMode()])

  const initChart = useCallback(() => {
    if (!containerRef.current || chartRef.current) return
    const chart = echarts.init(containerRef.current)
    chartRef.current = chart
    setInitialized(true)

    window.addEventListener('resize', () => {
      chart.resize()
    })

    const opt = options()
    chart.setOption(opt)
  }, [options])

  useEffect(() => {
    initChart()
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
      if (chartRef.current) {
        chartRef.current.dispose()
        chartRef.current = null
      }
      window.removeEventListener('resize', () => {})
    }
  }, [initChart])

  // Debounced live update: only series data changes.
  useEffect(() => {
    if (!chartRef.current || !initialized) return
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }
    debounceRef.current = setTimeout(() => {
      chartRef.current!.setOption({ series: [{ data: options().series?.[0]?.data }] })
      debounceRef.current = null
    }, 1000)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [positiveBreakdown, total, initialized, options])

  return (
    <Card className="ob-card-surface overflow-hidden flex flex-col lg:flex-row">
      {/* Chart canvas: flex: 1 1 0 */}
      <div className="flex-1 min-w-0 lg:min-w-[280px]">
        <CardHeader className="px-5 pt-4 pb-3 flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CardTitle className="text-sm font-medium text-foreground">Asset allocation</CardTitle>
            <CardDescription className="text-xs">Live breakdown by asset class</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-5 pb-4">
          <div
            ref={containerRef}
            aria-label="Asset allocation pie chart"
            className="w-full h-[300px] shrink-0"
          />
        </CardContent>
      </div>

      {/* Legend on the right (desktop) */}
      {!legendOpen && positiveBreakdown.length > 0 && (
        <div className="hidden lg:flex flex-col gap-1 w-[150px] shrink-0 border-l border-white/[0.07]">
          <CardHeader className="px-4 py-2 border-b border-white/[0.07]">
            <CardTitle className="text-xs font-medium text-muted-foreground">Legend</CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3 space-y-1.5">
            {positiveBreakdown.map((s, i) => {
              const color = s.color || PALETTE[i % PALETTE.length]
              const pct = denom > 0 ? ((s.value / denom) * 100).toFixed(1) : '0'
              return (
                <div key={s.name} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.04] cursor-default group">
                  <span className="grid place-items-center size-2 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                  <span className="text-xs truncate">{s.name}</span>
                  <span className="ml-auto text-right tabular-nums text-xs">
                    {privacyMode() ? '••••' : <MaskedValue value={s.value} />}
                    <span className="text-[0.65rem] text-white/60 ml-1">({pct}%)</span>
                  </span>
                </div>
              )
            })}
          </CardContent>
        </div>
      )}

      {/* Mobile: legend as dropdown below chart */}
      {legendOpen && positiveBreakdown.length > 0 && (
        <div className="lg:hidden px-5 py-3 border-t border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted-foreground">Legend</span>
            <button
              type="button"
              onClick={() => setLegendOpen(false)}
              className="text-xs text-[#4c9bff] hover:text-[#4c9bff]/80"
            >
              Close
            </button>
          </div>
          <div className="space-y-1">
            {positiveBreakdown.map((s, i) => {
              const color = s.color || PALETTE[i % PALETTE.length]
              const pct = denom > 0 ? ((s.value / denom) * 100).toFixed(1) : '0'
              return (
                <div key={s.name} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.04] cursor-default group">
                  <span className="grid place-items-center size-2 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                  <span className="text-xs truncate">{s.name}</span>
                  <span className="ml-auto text-right tabular-nums text-xs">
                    {privacyMode() ? '••••' : <MaskedValue value={s.value} />}
                    <span className="text-[0.65rem] text-white/60 ml-1">({pct}%)</span>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Mobile legend toggle button */}
      {positiveBreakdown.length > 0 && (
        <div className="lg:hidden px-5 py-2 border-t border-white/[0.07] flex items-center justify-between">
          <button
            type="button"
            onClick={() => setLegendOpen(true)}
            className="flex items-center gap-1.5 text-xs font-medium text-[#4c9bff] hover:text-[#4c9bff]/80"
          >
            <span className="size-3.5">▾</span>
            <span>Legend ({positiveBreakdown.length})</span>
          </button>
        </div>
      )}
    </Card>
  )
}
