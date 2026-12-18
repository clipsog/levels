import { Bitcoin, Landmark } from 'lucide-react'
import { Badge } from '@/components/obsidian/badge'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { btcText, satsText } from '@/bitcoin'
import { MaskedValue } from '@/components/MaskedValue'
import { linked } from '@/linked'
import { s } from '@/store'

/** Dashboard split: money held at banks/platforms vs watch-only Bitcoin self-custody. */
export function WealthSplit({ onOpenBitcoin }: { onOpenBitcoin?: () => void }) {
  const l = linked()
  const wallets = s().bitcoin.wallets
  const bankAccounts = l?.accounts ?? []
  const bankAssets = bankAccounts.filter((a) => a.class === 'cash' || a.class === 'investment')
  const bankTotal = bankAssets.reduce((sum, a) => sum + a.balance, 0)
  const debtTotal = bankAccounts.filter((a) => a.class === 'liability').reduce((sum, a) => sum + a.balance, 0)
  const btcSats = wallets.reduce((sum, w) => sum + (w.snapshot?.balance.total ?? 0), 0)
  const syncedWallets = wallets.filter((w) => w.lastSyncedAt).length

  return (
    <section aria-label="Bank vs self-custody" className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <Card className="ob-card-surface py-4 gap-2 bg-[radial-gradient(120%_90%_at_100%_0%,rgba(76,155,255,0.06)_0%,transparent_55%)]">
        <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid place-items-center size-8 rounded-[10px] bg-white/[0.06] border border-white/[0.07] text-[#4c9bff]">
              <Landmark className="size-4" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-[0.94rem] font-medium text-white/85">Bank &amp; platform-held</CardTitle>
              <CardDescription className="text-xs">Read-only linked accounts</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="border-white/10 bg-white/[0.04] text-white/60 font-normal shrink-0">
            Banks
          </Badge>
        </CardHeader>
        <CardContent className="px-5 space-y-1">
          <div className="num text-2xl font-semibold tracking-[-0.02em] text-foreground"><MaskedValue value={bankTotal} /></div>
          <div className="text-xs text-muted-foreground">
            {bankAssets.length === 0
              ? 'No linked balances yet'
              : `${bankAssets.length} account${bankAssets.length === 1 ? '' : 's'} · deposits & investments`}
            {debtTotal > 0 ? (
              <span> · <MaskedValue value={debtTotal} /> owed</span>
            ) : ''}
          </div>
        </CardContent>
      </Card>

      <Card className="ob-card-surface py-4 gap-2 bg-[radial-gradient(120%_90%_at_100%_0%,rgba(247,147,26,0.08)_0%,transparent_55%)]">
        <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid place-items-center size-8 rounded-[10px] bg-white/[0.06] border border-white/[0.07] text-[#f7931a]">
              <Bitcoin className="size-4" />
            </span>
            <div className="min-w-0">
              <CardTitle className="text-[0.94rem] font-medium text-white/85">Self-custody</CardTitle>
              <CardDescription className="text-xs">Watch-only · public descriptors only</CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="border-[#f7931a]/25 bg-[#f7931a]/10 text-[#f7b267] font-normal shrink-0">
            Bitcoin
          </Badge>
        </CardHeader>
        <CardContent className="px-5 space-y-1">
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="num text-2xl font-semibold tracking-[-0.02em] text-foreground">
                {wallets.length ? `${btcText(btcSats)} BTC` : '—'}
              </div>
              <div className="text-xs text-muted-foreground">
                {wallets.length === 0
                  ? 'No watch-only wallets yet'
                  : `${satsText(btcSats)} · ${wallets.length} wallet${wallets.length === 1 ? '' : 's'}${
                      syncedWallets ? ` · ${syncedWallets} synced` : ' · not synced yet'
                    }`}
              </div>
            </div>
            {onOpenBitcoin && (
              <Button type="button" size="sm" variant="outline" onClick={onOpenBitcoin} className="shrink-0">
                Open Bitcoin
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  )
}
