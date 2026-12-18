import type { LinkedHolding } from '@/linked'
import { money } from '@/format'
import { formatPrice, returnColor, type HoldingQuote } from './quote'

type HoldingItemProps = {
  p: LinkedHolding
  quote: HoldingQuote | undefined
  active: boolean
  onSelect: (h: LinkedHolding) => void
}

/** Single holding row: logo, ticker, live price, and day-to-date return
 * with sign/color. */
export function HoldingItem({ p, quote, active, onSelect }: HoldingItemProps) {
  const currentPrice = quote?.currentPrice ?? p.price ?? 0
  const dailyReturnPct = quote?.dailyReturnPct ?? 0
  const logoUrl = quote?.logoUrl

  const gain = (p.value ?? 0) - (p.cost ?? 0)
  const gainPct = p.cost ? (gain / p.cost) * 100 : 0
  const isIn = gain >= 0

  return (
    <tr
      key={p.id}
      onClick={() => void onSelect(p)}
      className={`text-xs group cursor-pointer hover:bg-white/[0.03] transition-colors ${
        active ? 'bg-white/[0.06] border-l-2 border-[#3ddc7a]' : ''
      }`}
    >
      <td className="pr-4 py-2">
        <div className="flex items-center gap-2">
          {logoUrl ? (
            <img
              className="holding-logo"
              src={logoUrl}
              alt={`${p.ticker || p.name} logo`}
              width={24}
              height={24}
              loading="lazy"
              decoding="async"
            />
          ) : null}
          <div className="min-w-0">
            <div className="text-white/90 truncate">{p.name}</div>
            <div className="text-xs text-muted-foreground truncate">{p.ticker || '—'}</div>
          </div>
        </div>
      </td>
      <td className="text-right pr-4 py-2 text-white/80 truncate">{p.ticker || '—'}</td>
      <td className="text-right pr-4 py-2 num text-muted-foreground">{formatPrice(currentPrice)}</td>
      <td className={`text-right pr-4 py-2 num font-medium ${returnColor(dailyReturnPct)}`}>
        {dailyReturnPct >= 0 ? '+' : ''}{dailyReturnPct.toFixed(2)}%
      </td>
      <td className="text-right pr-4 py-2 text-muted-foreground">{p.type}</td>
      <td className="text-right pr-4 py-2 num text-muted-foreground">{p.qty?.toFixed(4) ?? '—'}</td>
      <td className="text-right pr-4 py-2 num text-muted-foreground">{money(p.cost ?? 0)}</td>
      <td className="text-right pr-4 py-2 num">
        <span className={`font-medium ${isIn ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>{money(p.value ?? 0)}</span>
        <br />
        <span className={`text-[0.7rem] ${isIn ? 'text-[#3ddc7a]/90' : 'text-[#f07a6a]/90'}`}>{isIn ? '+' : ''}${gainPct.toFixed(1)}%</span>
      </td>
    </tr>
  )
}
