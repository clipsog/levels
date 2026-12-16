import { useMemo, useState } from 'react'
import { ArrowLeft, Check, Search, ShieldCheck } from 'lucide-react'
import { motion } from 'motion/react'
import { connectBank, type BankInfo } from '@/banks'
import { BankMonogram, BetaBadge, useBanks } from '@/components/BankBits'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Input } from '@/components/obsidian/input'
import { Spinner } from '@/components/obsidian/spinner'
import { ago } from '@/linked'

function stateText(b: BankInfo, startedHere: boolean): { text: string; tone: string } | null {
  if (b.running) return { text: b.progress?.message || (b.headed ? `Sign in to ${b.name} in the window that opened.` : 'Syncing…'), tone: 'text-[#4c9bff]' }
  if (startedHere && b.lastResult) {
    if (b.lastResult.ok) return { text: 'Connected and synced. Your accounts are on the Bank page.', tone: 'text-[#3ddc7a]' }
    if (b.lastResult.code === 'NEEDS_SIGNIN') return { text: 'Sign-in did not finish (window closed or timed out). Try Connect again.', tone: 'text-[#f2b54a]' }
    return { text: 'Could not read this bank. Try again, or see data/bank-sync/last-run.log.', tone: 'text-[#f07a6a]' }
  }
  if (b.needsSignIn) return { text: 'Session expired — connect again to sign in.', tone: 'text-[#f2b54a]' }
  if (b.connected) return { text: b.lastSync ? `Connected · synced ${ago(b.lastSync)}` : 'Connected', tone: 'text-[#3ddc7a]' }
  return null
}

function hostOf(url?: string): string {
  try {
    return url ? new URL(url).host : ''
  } catch {
    return ''
  }
}

// Internal providers, not banks a person picks here.
const HIDDEN_PROVIDERS = new Set(['plaid', 'direct-login'])

export function ConnectBankView({ onDone }: { onDone: () => void }) {
  const { banks, refresh, error } = useBanks()
  const [query, setQuery] = useState('')
  const [started, setStarted] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const anyRunning = !!banks?.some((b) => b.running)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (banks ?? []).filter((b) => !HIDDEN_PROVIDERS.has(b.id)).filter((b) => !q || b.name.toLowerCase().includes(q) || b.id.includes(q))
  }, [banks, query])

  async function onConnect(b: BankInfo) {
    setMessage('')
    const err = await connectBank(b.id)
    if (err) {
      setMessage(err)
      return
    }
    setStarted(b.id)
    await refresh()
  }

  return (
    <motion.div
      key="connect-view"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-5"
    >
      <header className="space-y-1.5">
        <button type="button" onClick={onDone} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer">
          <ArrowLeft className="size-3.5" /> Bank
        </button>
        <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
          Connect a bank
        </h1>
        <p className="text-sm text-muted-foreground max-w-[60ch]">
          Pick your bank. A window opens on the bank&apos;s own sign-in page — sign in there as usual, including the 2FA code. Levels
          then reads your accounts and recent transactions and keeps them synced, like KOHO.
        </p>
      </header>

      <Card className="ob-card-surface py-4 gap-2">
        <CardContent className="px-5 flex gap-3 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0 text-[#3ddc7a] mt-0.5" />
          <p>
            Levels never sees or saves your password or 2FA codes — you type them into the bank&apos;s page, not into Levels. The browser
            runs on this Mac and talks only to your bank. Read-only: Levels can&apos;t move money.
          </p>
        </CardContent>
      </Card>

      <Card className="ob-card-surface py-5 gap-4">
        <CardHeader className="px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Banks</CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Banks marked Beta use auto-connect and have not been tried on their real sites yet.
            </CardDescription>
          </div>
          <label className="relative w-full sm:w-64">
            <span className="sr-only">Search banks</span>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search banks"
              className="pl-9 bg-white/[0.05] border-white/10"
            />
          </label>
        </CardHeader>
        <CardContent className="px-5">
          {error && !banks && <p className="text-sm text-[#f07a6a]">Levels server is not reachable.</p>}
          {!banks && !error && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-4" /> Loading banks…
            </div>
          )}
          {message && (
            <p className="mb-3 text-sm text-[#f07a6a]" role="status">
              {message}
            </p>
          )}
          {banks && shown.length === 0 && <p className="text-sm text-muted-foreground">No bank matches “{query}”.</p>}
          <ul className="divide-y divide-white/[0.07]">
            {shown.map((b) => {
              const st = stateText(b, started === b.id)
              return (
                <li key={b.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <BankMonogram bank={b} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[0.95rem] font-medium text-foreground">{b.name}</span>
                      <BetaBadge bank={b} />
                    </div>
                    {st ? (
                      <div className={`text-xs mt-0.5 ${st.tone}`} role={b.running ? 'status' : undefined} aria-live="polite">
                        {st.text}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground mt-0.5 truncate">{hostOf(b.loginUrl)}</div>
                    )}
                  </div>
                  {b.running ? (
                    <Spinner className="size-4 text-[#4c9bff]" />
                  ) : b.connected && !b.needsSignIn ? (
                    <span className="inline-flex items-center gap-1 text-xs text-[#3ddc7a]">
                      <Check className="size-3.5" /> Connected
                    </span>
                  ) : (
                    <Button type="button" size="sm" disabled={anyRunning} onClick={() => void onConnect(b)}>
                      {b.needsSignIn ? 'Sign in again' : 'Connect'}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </CardContent>
      </Card>
    </motion.div>
  )
}
