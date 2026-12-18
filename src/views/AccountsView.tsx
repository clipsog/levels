import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, CreditCard, Landmark, PiggyBank, Search, X, Unplug } from 'lucide-react'
import { motion } from 'motion/react'
import { Badge } from '@/components/obsidian/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/obsidian/empty'
import { Input } from '@/components/obsidian/input'
import { NumberAnimation } from '@/components/obsidian/number-animation'
import { dateText, money } from '@/format'
import { MaskedValue } from '@/components/MaskedValue'
import { ago, categoryOf, instShort, linked, linkedOf } from '@/linked'
import { s, privacyMode } from '@/store'

type FlowFilter = 'all' | 'in' | 'out'

const zeroedCurrency = (text: string) => text.replace(/\d+/g, '0')

function BalanceReveal({ value, delay = 100 }: { value: number; delay?: number }) {
  const formatted = money(value)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const wait = reduced ? 0 : delay
    const id = window.setTimeout(() => setReady(true), wait)
    return () => window.clearTimeout(id)
  }, [delay])

  const shown = ready ? (privacyMode() ? '••••' : formatted) : zeroedCurrency(formatted)

  return (
    <NumberAnimation
      value={shown}
      duration={0.55}
      stagger={0.04}
      spins={0}
      align="end"
      className="num text-[1.95rem] sm:text-[2.2rem] font-semibold tracking-[-0.028em] text-[#f9fbff] leading-[1.12]"
    />
  )
}

export function AccountsView() {
  const l = linked()
  const state = s()
  const [flow, setFlow] = useState<FlowFilter>('all')
  const [query, setQuery] = useState('')

  const cashAccounts = useMemo(() => (l ? l.accounts.filter((a) => a.class === 'cash') : []), [l])
  const liabilityAccounts = useMemo(() => (l ? l.accounts.filter((a) => a.class === 'liability') : []), [l])
  const creditCards = liabilityAccounts.filter((a) => /credit/i.test(a.subtype) || /credit/i.test(a.name))
  const loans = liabilityAccounts.filter((a) => !/credit/i.test(a.subtype) && !/credit/i.test(a.name))
  const investments = l ? linkedOf('investment') : []

  const acctsMap = useMemo(() => new Map((l?.accounts ?? []).map((a) => [a.id, a])), [l])

  const sortedTxs = useMemo(() => {
    if (!l) return []
    return [...l.transactions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [l])

  const filteredTxs = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sortedTxs.filter((t) => {
      if (flow === 'in' && !(t.amount > 0)) return false
      if (flow === 'out' && !(t.amount < 0)) return false
      if (!q) return true
      const merchant = (t.merchant || t.name).toLowerCase()
      const cat = categoryOf(state, t).toLowerCase()
      return merchant.includes(q) || t.name.toLowerCase().includes(q) || cat.includes(q)
    })
  }, [sortedTxs, flow, query, state])

  const shownTxs = useMemo(() => filteredTxs.slice(0, 300), [filteredTxs])

  const instLabel = l?.institutions.map((i) => instShort(i.name)).join(' · ') || 'Read-only bank connection'
  const flowIndex = flow === 'all' ? 0 : flow === 'in' ? 1 : 2

  if (!l) {
    return (
      <motion.div
        key="accounts-view"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="space-y-5"
      >
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
              Accounts
            </h1>
            <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
              <span>{instLabel} · Read-only</span>
            </div>
          </div>
        </header>
        <Card className="ob-card-surface">
          <CardContent className="py-6">
            <Empty className="border border-dashed border-white/10">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="bg-white/[0.06] text-foreground">
                  <Landmark className="size-5" />
                </EmptyMedia>
                <EmptyTitle>No bank data synced yet</EmptyTitle>
                <EmptyDescription>
                  Connect a bank in Connections, or press Sync to pull your read-only balances and recent activity directly to this Mac.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>
      </motion.div>
    )
  }

  return (
    <motion.div
      key="accounts-view"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-5"
    >
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
            Accounts
          </h1>
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
            <span>{instLabel} · Read-only</span>
            <span className="relative flex -mr-1">
              <span className="absolute inset-0 flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-muted-foreground">
                Synced {ago(l.syncedAt)}
              </span>
            </span>
          </div>
        </div>
      </header>

      {/* Cash accounts */}
      {cashAccounts.length > 0 && (
        <section aria-label="Cash accounts" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {cashAccounts.map((a, idx) => {
            const isSavings = a.subtype === 'savings' || /saving/i.test(a.name)
            return (
              <motion.div
                key={a.id}
                initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ duration: 0.36, delay: 0.05 + idx * 0.07, ease: [0.23, 1, 0.32, 1] }}
              >
                <Card
                  className={`ob-card-surface ob-card-surface-hover h-full gap-3 py-5 relative overflow-hidden ${
                    isSavings
                      ? 'bg-[radial-gradient(120%_90%_at_100%_0%,rgba(61,220,122,0.07)_0%,transparent_55%)]'
                      : 'bg-[radial-gradient(120%_90%_at_100%_0%,rgba(76,155,255,0.07)_0%,transparent_55%)]'
                  }`}
                >
                  <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`grid place-items-center size-7 rounded-lg bg-white/[0.06] border border-white/[0.07] ${
                          isSavings ? 'text-[#3ddc7a]' : 'text-[#4c9bff]'
                        }`}
                      >
                        {isSavings ? <PiggyBank className="size-4" /> : <CreditCard className="size-4" />}
                      </span>
                      <CardTitle className="text-[0.94rem] font-medium text-white/80 truncate">{a.name}</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent className="px-5 space-y-2.5">
                    <div>
                      <BalanceReveal value={a.balance} delay={110 + idx * 75} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>{instShort(a.institution)}</span>
                      <span>
                        {a.available != null && Math.abs(a.available - a.balance) > 0.005
                          ? <><MaskedValue value={a.available} /> available</>
                          : `Synced ${ago(l.institutions.find((i) => (i.institutionId || i.id) === a.institutionId)?.updatedAt ?? l.syncedAt)}`}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            )
          })}
        </section>
      )}

      {/* Credit cards */}
      {creditCards.length > 0 && (
        <section aria-label="Credit cards" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {creditCards.map((a, idx) => (
            <motion.div
              key={a.id}
              initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              transition={{ duration: 0.36, delay: 0.05 + idx * 0.07, ease: [0.23, 1, 0.32, 1] }}
            >
              <Card className="ob-card-surface ob-card-surface-hover h-full gap-3 py-5 bg-[radial-gradient(120%_90%_at_100%_0%,rgba(240,122,106,0.07)_0%,transparent_55%)]">
                <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="grid place-items-center size-7 rounded-lg bg-white/[0.06] border border-white/[0.07] text-[#f07a6a]">
                      <CreditCard className="size-4" />
                    </span>
                    <CardTitle className="text-[0.94rem] font-medium text-white/80 truncate">{a.name}</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="px-5 space-y-2.5">
                  <div>
                    <BalanceReveal value={a.balance} delay={110 + idx * 75} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{instShort(a.institution)}</span>
                    <span>{a.limitEstimate != null ? <>Limit <MaskedValue value={a.limitEstimate} /></> : 'Credit card'}</span>
                  </div>
                </CardContent>
              </Card>
              </motion.div>
            )
         )}
        </section>
      )}

      {/* Loans */}
      {loans.length > 0 && (
        <section aria-label="Loans" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {loans.map((a, idx) => (
            <motion.div
              key={a.id}
              initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              transition={{ duration: 0.36, delay: 0.05 + idx * 0.07, ease: [0.23, 1, 0.32, 1] }}
            >
              <Card className="ob-card-surface ob-card-surface-hover h-full gap-3 py-5 bg-[radial-gradient(120%_90%_at_100%_0%,rgba(192,139,255,0.07)_0%,transparent_55%)]">
                <CardHeader className="px-5 flex flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="grid place-items-center size-7 rounded-lg bg-white/[0.06] border border-white/[0.07] text-[#c08bff]">
                      <Unplug className="size-4" />
                    </span>
                    <CardTitle className="text-[0.94rem] font-medium text-white/80 truncate">{a.name}</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="px-5 space-y-2.5">
                  <div>
                    <BalanceReveal value={a.balance} delay={110 + idx * 75} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{instShort(a.institution)}</span>
                    <span>{a.nextPaymentDue ? `Due ${dateText(a.nextPaymentDue)}` : 'Loan'}</span>
                  </div>
                </CardContent>
              </Card>
              </motion.div>
            )
         )}
        </section>
      )}

      {/* Linked investments hint */}
      {investments.length > 0 && (
        <Card className="ob-card-surface py-3">
          <CardContent className="px-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>{investments.length} linked investment account{investments.length === 1 ? '' : 's'}</span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Transactions list */}
      <Card className="ob-card-surface py-5 gap-4">
        <CardHeader className="px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base text-white/90">Transactions</CardTitle>
            <CardDescription className="text-xs mt-0.5">
              {sortedTxs.length === 0
                ? 'No synced activity yet'
                : query || flow !== 'all'
                  ? `${filteredTxs.length} matching transaction${filteredTxs.length === 1 ? '' : 's'}${
                      filteredTxs.length > shownTxs.length ? ` · showing latest ${shownTxs.length}` : ''
                    }`
                  : sortedTxs.length > shownTxs.length
                    ? `Latest ${shownTxs.length} of ${sortedTxs.length} transactions`
                    : `${sortedTxs.length} transaction${sortedTxs.length === 1 ? '' : 's'}`}
            </CardDescription>
          </div>

          <div className="ob-seg self-start sm:self-auto" role="radiogroup" aria-label="Filter transactions" style={{ '--n': 3, '--idx': flowIndex } as React.CSSProperties}>
            <span className="ob-seg-thumb" aria-hidden="true" />
            {(['all', 'in', 'out'] as const).map((opt) => {
              const active = flow === opt
              const label = opt === 'all' ? 'All' : opt === 'in' ? 'In' : 'Out'
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setFlow(opt)}
                  className={`relative z-10 h-7 px-3.5 text-[0.82rem] font-medium rounded-[7px] transition-colors cursor-pointer ${
                    active ? 'text-foreground' : 'text-muted-foreground hover:text-white/80'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </CardHeader>

        <CardContent className="px-5 space-y-3">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search merchant or category…"
              aria-label="Search transactions"
              className="pl-9 pr-9 h-9 bg-white/[0.045] border-white/[0.08] text-sm placeholder:text-white/40 focus-visible:border-primary"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-2 grid place-items-center size-6 rounded-md text-muted-foreground hover:text-foreground hover:bg-white/[0.08]">
                <X className="size-3.5" />
              </button>
            )}
          </div>

          {shownTxs.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {query || flow !== 'all' ? 'No transactions match this filter.' : 'No transactions yet.'}
            </div>
          ) : (
            <ul className="divide-y divide-white/[0.05] -mx-2">
              {shownTxs.map((t) => {
                const acct = acctsMap.get(t.accountId)
                const isIn = t.amount > 0
                const cat = categoryOf(state, t)
                const meta = [dateText(t.date), acct?.name, t.pending ? 'Pending' : ''].filter(Boolean).join(' · ')
                return (
                  <li key={t.id} className="flex items-center gap-3 px-2.5 py-3 rounded-xl transition-colors hover:bg-white/[0.035] flex-wrap sm:flex-nowrap">
                    <span
                      aria-hidden="true"
                      className={`grid place-items-center size-8 rounded-[10px] shrink-0 ${
                        isIn ? 'bg-[#2ecc71]/12 text-[#3ddc7a]' : 'bg-white/[0.055] text-muted-foreground'
                      }`}
                    >
                      {isIn ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1 basis-[55%] sm:basis-auto">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[0.94rem] font-medium text-white/92 truncate">{t.merchant || t.name}</span>
                        {t.pending && (
                          <Badge className="bg-[#f2b54a]/14 text-[#f2b54a] border-[#f2b54a]/25 text-[0.68rem] px-1.5 py-0">
                            Pending
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground truncate mt-0.5">{meta}</div>
                    </div>
                    <Badge variant="outline" className="order-4 sm:order-none ml-11 sm:ml-0 border-white/10 bg-white/[0.035] text-white/65 font-normal text-[0.72rem] shrink-0">
                      {cat}
                    </Badge>
                    <span className={`num shrink-0 text-right font-semibold text-[0.95rem] sm:min-w-[5.5rem] ${
                      isIn ? 'text-[#3ddc7a]' : 'text-white/92'
                    }`}>
                      {isIn ? '+' : ''}<MaskedValue value={Math.abs(t.amount)} />
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </motion.div>
  )
}
