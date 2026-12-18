import { type HoldingDisplayMode, type HoldingTimeframe } from '@/linked'
import { Button } from '@/components/obsidian/button'

type ViewControlsProps = {
  mode: HoldingDisplayMode
  timeframe: HoldingTimeframe
  onModeChange: (mode: HoldingDisplayMode) => void
  onTimeframeChange: (timeframe: HoldingTimeframe) => void
}

const TIMEFRAMES: HoldingTimeframe[] = ['1D', '1W', '1M', 'YTD', 'ALL']

const MODES: { id: HoldingDisplayMode; label: string }[] = [
  { id: 'value', label: 'Value' },
  { id: 'return', label: 'Return' },
]

/**
 * ViewControls: segmented Value/Return toggle + timeframe selector placed
 * above the holdings list. Fully controlled by the parent; preferences are
 * persisted by the caller (InvestmentsView) via loadHoldingViewPrefs /
 * saveHoldingViewPrefs.
 */
export function ViewControls({ mode, timeframe, onModeChange, onTimeframeChange }: ViewControlsProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
      {/* Value / Return segmented toggle */}
      <div
        role="group"
        aria-label="Holdings display mode"
        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-1"
      >
        {MODES.map((m) => {
          const active = mode === m.id
          return (
            <Button
              key={m.id}
              type="button"
              size="sm"
              variant={active ? 'default' : 'outline'}
              aria-pressed={active}
              onClick={() => onModeChange(m.id)}
              className={`rounded-md px-3 py-1.5 text-xs shrink-0 whitespace-nowrap ${
                active
                  ? 'bg-white/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                  : 'text-white/60 hover:text-foreground hover:bg-white/[0.06]'
              }`}
            >
              {m.label}
            </Button>
          )
        })}
      </div>

      {/* Timeframe selector */}
      <div className="flex items-center gap-2">
        <span className="text-[0.72rem] text-muted-foreground uppercase tracking-wider whitespace-nowrap shrink-0">
          Timeframe
        </span>
        <div
          role="group"
          aria-label="Return timeframe"
          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-1"
        >
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf
            return (
              <Button
                key={tf}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                onClick={() => onTimeframeChange(tf)}
                className={`rounded-md px-2.5 py-1.5 text-xs shrink-0 whitespace-nowrap ${
                  active
                    ? 'bg-white/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                    : 'text-white/60 hover:text-foreground hover:bg-white/[0.06]'
                }`}
              >
                {tf}
              </Button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
