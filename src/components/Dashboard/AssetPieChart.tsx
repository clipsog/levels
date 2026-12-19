import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as echarts from 'echarts'
import { Toggle } from '@/components/obsidian/toggle'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { MaskedValue } from '@/components/MaskedValue'
import { privacyMode } from '@/store'
import { getNetWorthTotal } from '@/calc'
import { generateShades } from '@/utils/colorShades'

const PALETTE = ['#3ddc7a', '#4c9bff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6', '#94a3b8', '#60a5fa']

type AssetSlice = {
  name: string
  value: number
  color?: string
}

type SubCategory = {
  name: string
  value: number
}

type AssetPieChartProps = {
  breakdown: AssetSlice[]
  total: number
  subCategories?: Map<string, SubCategory[]>
}

/** Asset allocation pie chart rendered with ECharts (pie-custom pattern).
 * Data source: live asset breakdown (cash, investments, debt, crypto) from
 * selectNetWorthBreakdown in src/calc.ts. The total is computed with
 * getNetWorthTotal so it always matches the line graph's latest point.
 * The chart re-renders on every breakdown change (debounced to at most once
 * per second) so it always reflects real-time net-worth values.
 *
 * Layout: vertical flex stack — chart canvas on top, legend below. Legend is
 * always visible so it never gets cut off.
 *
 * Detailed view: when enabled, expands each top-level category into its
 * sub-categories (individual accounts), each rendered with a shade of the
 * parent category's base color. */
export function AssetPieChart({ breakdown, total, subCategories }: AssetPieChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [initialized, setInitialized] = useState(false)
  const [detailedView, setDetailedView] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const positiveBreakdown = breakdown.filter((s) => s.value > 0)

  /** When detailed view is on, flatten sub-categories with shades of their
   * parent's base color. Otherwise show top-level categories as-is. */
  const chartSlices = useMemo(() => {
    if (!detailedView || !subCategories) {
      return positiveBreakdown.map((s) => ({
        name: s.name,
        value: s.value,
        color: s.color,
        parent: '',
      }))
    }

    const slices: Array<{ name: string; value: number; color?: string; parent: string }> = []
    for (const cat of positiveBreakdown) {
      const subs = subCategories.get(cat.name) ?? []
      const positiveSubs = subs.filter((s) => s.value > 0)
      if (positiveSubs.length === 0) {
        slices.push({ name: cat.name, value: cat.value, color: cat.color, parent: '' })
        continue
      }
      const baseColor = cat.color || PALETTE[slices.length % PALETTE.length]
      const shades = generateShades(baseColor, positiveSubs.length)
      positiveSubs.forEach((sub, i) => {
        slices.push({
          name: `${cat.name} · ${sub.name}`,
          value: sub.value,
          color: shades[i],
          parent: cat.name,
        })
      })
    }
    return slices
  }, [detailedView, subCategories, positiveBreakdown])

  const chartDenom = chartSlices.reduce((sum, s) => sum + s.value, 0)

  const options = useCallback(() => {
    const colors = chartSlices.map((s) => s.color || PALETTE[chartSlices.indexOf(s) % PALETTE.length])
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
          const pct = chartDenom > 0 ? ((value / chartDenom) * 100).toFixed(1) : '0'
          const formatted = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
          return `${name}<br/>${formatted} (${pct}%)`
        },
      },
      legend: {
        show: false, // Legend is rendered in HTML below the chart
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
          data: chartSlices.map((s) => ({
            value: s.value,
            name: s.name,
            itemStyle: { color: s.color },
          })),
        },
      ],
      color: colors,
      backgroundColor: 'transparent',
    }
  }, [chartSlices, total, chartDenom, privacyMode()])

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
  }, [chartSlices, total, initialized, options])

  return (
    <Card className="ob-card-surface overflow-hidden flex flex-col">
      {/* Chart canvas on top */}
      <div className="flex-1 min-w-0">
        <CardHeader className="px-5 pt-4 pb-3 flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CardTitle className="text-sm font-medium text-foreground">Asset allocation</CardTitle>
            <CardDescription className="text-xs">Live breakdown by asset class</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Toggle
              checked={detailedView}
              onCheckedChange={setDetailedView}
              label="Detailed view"
            />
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

      {/* Legend below the chart */}
      {chartSlices.length > 0 && (
        <div className="border-t border-white/[0.07] px-5 py-3">
          <CardHeader className="px-0 py-0 border-0">
            <CardTitle className="text-xs font-medium text-muted-foreground">Legend</CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-0 space-y-1">
            {chartSlices.map((s, i) => {
              const color = s.color || PALETTE[i % PALETTE.length]
              const pct = chartDenom > 0 ? ((s.value / chartDenom) * 100).toFixed(1) : '0'
              return (
                <div key={s.name} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.04] cursor-default group">
                  <span className="grid place-items-center size-2 rounded-sm shrink-0" style={{ backgroundColor: color }} />
                  <span className={`text-xs ${detailedView ? 'pl-2' : ''}`}>{s.name}</span>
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
    </Card>
  )
}
