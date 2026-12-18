import { Card, CardContent, CardHeader, CardTitle } from '@/components/obsidian/card'
import { MaskedValue } from '@/components/MaskedValue'
import { privacyMode } from '@/store'

type AccountEntry = { name: string; balance: number }

type AccountSummaryCardsProps = {
  categories: Record<string, AccountEntry[]>
}

/** Account summary cards: one card per category (Cash, Investments, Credit/Debts, BTC),
 * each listing individual accounts with their balances. Values are masked when
 * privacy mode is enabled. */
export function AccountSummaryCards({ categories }: AccountSummaryCardsProps) {
  const categoryOrder = ['Cash', 'Investments', 'Credit/Debts', 'BTC']

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {categoryOrder.map((cat) => {
        const accounts = categories[cat] ?? []
        const total = accounts.reduce((sum, a) => sum + a.balance, 0)
        return (
          <Card key={cat} className="ob-card-surface overflow-hidden">
            <CardHeader className="px-4 py-2.5 flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-xs font-medium text-foreground">{cat}</CardTitle>
              <span className={`num text-xs font-semibold tabular-nums ${total >= 0 ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>
                {privacyMode() ? '••••' : <MaskedValue value={total} />}
              </span>
            </CardHeader>
            <CardContent className="px-4 pb-3">
              {accounts.length === 0 ? (
                <div className="text-xs text-muted-foreground text-center py-2">No accounts</div>
              ) : (
                <ul className="space-y-1.5">
                  {accounts.map((a) => (
                    <li key={a.name} className="flex items-center justify-between px-2 py-1 rounded-lg hover:bg-white/[0.03]">
                      <span className="text-xs truncate">{a.name}</span>
                      <span className={`text-right tabular-nums text-xs font-medium ${a.balance >= 0 ? 'text-white/90' : 'text-[#f07a6a]'}`}>
                        {privacyMode() ? '••••' : <MaskedValue value={a.balance} />}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
