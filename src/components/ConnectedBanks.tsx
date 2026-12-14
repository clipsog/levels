import { useState } from 'react'
import { Plus, RefreshCw, Unplug } from 'lucide-react'
import { connectBank, disconnectBank, syncBank, type BankInfo } from '@/banks'
import { BankMonogram, BetaBadge, useBanks } from '@/components/BankBits'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/obsidian/dialog'
import { Spinner } from '@/components/obsidian/spinner'
import { money } from '@/format'
import { ago, linked, loadLinked } from '@/linked'
import { rerender } from '@/store'

/** Connected banks on the Bank page: accounts grouped by bank, last sync, Sync now, Sign in again, Disconnect. */
export function ConnectedBanks({ onConnect }: { onConnect: () => void }) {
  const { banks, refresh } = useBanks()
  const [msg, setMsg] = useState('')
  const [confirming, setConfirming] = useState<BankInfo | null>(null)
  const [removeData, setRemoveData] = useState(false)
  const [busy, setBusy] = useState(false)
  const l = linked()
  const anyRunning = !!banks?.some((b) => b.running)
  const list = (banks ?? []).filter((b) => b.connected || b.needsSignIn || b.running || b.hasProfile)

  async function act(fn: () => Promise<string | null>) {
    setMsg('')
    const err = await fn()
    if (err) setMsg(err)
    await refresh()
  }

  async function onDisconnect() {
    if (!confirming) return
    setBusy(true)
    const err = await disconnectBank(confirming.id, removeData)
    setBusy(false)
    if (err) {
      setMsg(err)
    } else {
      setConfirming(null)
      if (removeData) {
        await loadLinked()
        rerender()
      }
    }
    await refresh()
  }

  return (
    <Card className="ob-card-surface py-5 gap-3">
      <CardHeader className="px-5 flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Connected banks</CardTitle>
          <CardDescription className="text-xs mt-0.5">Each bank syncs on this Mac through its own sign-in. Read-only.</CardDescription>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={onConnect} className="shrink-0">
          <Plus className="size-3.5" /> Connect a bank
        </Button>
      </CardHeader>
      <CardContent className="px-5">
        {msg && (
          <p className="mb-2 text-sm text-[#f07a6a]" role="status">
            {msg}
          </p>
        )}
        {banks && list.length === 0 && (
          <p className="text-sm text-muted-foreground">No bank connected yet. Use Connect a bank to sign in to one.</p>
        )}
        {!banks && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading…
          </div>
        )}
        <ul className="divide-y divide-white/[0.07]">
          {list.map((b) => {
            const accounts = (l?.accounts ?? []).filter((a) => a.institutionId === b.id)
            return (
              <li key={b.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <BankMonogram bank={b} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-foreground">{b.name}</span>
                      <BetaBadge bank={b} />
                    </div>
                    <div className={`text-xs mt-0.5 ${b.running ? 'text-[#4c9bff]' : b.needsSignIn ? 'text-[#f2b54a]' : 'text-muted-foreground'}`} aria-live="polite">
                      {b.running
                        ? b.progress?.message || 'Syncing…'
                        : b.needsSignIn
                          ? 'Session expired — sign in again to keep syncing.'
                          : b.lastSync
                            ? `Last synced ${ago(b.lastSync)}`
                            : 'Not synced yet'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {b.running ? (
                      <Spinner className="size-4 text-[#4c9bff]" />
                    ) : (
                      <>
                        {b.needsSignIn ? (
                          <Button type="button" size="sm" disabled={anyRunning} onClick={() => void act(() => connectBank(b.id))}>
                            Sign in again
                          </Button>
                        ) : (
                          <Button type="button" size="sm" variant="outline" disabled={anyRunning} onClick={() => void act(() => syncBank(b.id))}>
                            <RefreshCw className="size-3.5" /> Sync now
                          </Button>
                        )}
                        {!b.needsSignIn && (
                          <Button type="button" size="sm" variant="ghost" disabled={anyRunning} onClick={() => void act(() => connectBank(b.id))} title="Open a window and sign in again">
                            Sign in again
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          disabled={anyRunning}
                          aria-label={`Disconnect ${b.name}`}
                          title="Disconnect"
                          onClick={() => {
                            setRemoveData(false)
                            setConfirming(b)
                          }}
                          className="text-muted-foreground hover:text-[#f07a6a]"
                        >
                          <Unplug className="size-4" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {accounts.length > 0 && (
                  <ul className="ml-11 grid gap-1">
                    {accounts.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-3 text-xs">
                        <span className="text-white/75 truncate">
                          {a.name}
                          {a.mask ? ` ••${a.mask}` : ''}
                        </span>
                        <span className={`num font-medium ${a.class === 'liability' && a.balance > 0 ? 'text-[#f07a6a]' : 'text-foreground'}`}>
                          {a.class === 'liability' ? '−' : ''}
                          {money(a.balance)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </CardContent>

      <Dialog
        open={!!confirming}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirming(null)
        }}
      >
        <DialogContent className="bg-[#16171a] border-white/10 text-foreground">
          <DialogHeader>
            <DialogTitle>Disconnect {confirming?.name}?</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This signs Levels out of {confirming?.name} on this Mac: it deletes the saved browser session
              {confirming && !confirming.tuned ? ' and the pages Levels learned' : ''}. To connect again you will sign in again.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-start gap-2.5 text-sm text-white/80 cursor-pointer">
            <input type="checkbox" checked={removeData} onChange={(e) => setRemoveData(e.target.checked)} className="mt-1 accent-[#f07a6a]" />
            <span>Also remove its accounts and transactions from Levels (otherwise they stay, but stop updating).</span>
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void onDisconnect()}>
              {busy ? <Spinner className="size-4" /> : <Unplug className="size-4" />} Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
