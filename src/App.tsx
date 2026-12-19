import { useCallback, useEffect, useState } from 'react'
import { Activity, Bitcoin, CreditCard, Download, Eye, EyeOff, Landmark, Link, Lock, Layout, TrendingUp } from 'lucide-react'
import { AnimatePresence, MotionConfig } from 'motion/react'
import { BrandMark } from '@/components/BrandMark'
import { LegacyViewHost, type LegacyView } from '@/components/LegacyViewHost'
import { MaskedValue } from '@/components/MaskedValue'
import { netWorth } from '@/calc'
import { Button } from '@/components/obsidian/button'
import { ago, linked } from '@/linked'
import { loadFx, onFxChange } from '@/pending'
import { READ_ONLY } from '@/read-only'
import { downloadEncryptedBackup, load, lock, onRender, s, saveStatus, vaultStatus, privacyMode, setPrivacyMode } from '@/store'
import { loadSyncSettings } from '@/sync'
import { AccountsView } from '@/views/AccountsView'
import { BitcoinView } from '@/views/BitcoinView'
import { ConnectionsView } from '@/views/ConnectionsView'
import { DashboardView } from '@/views/DashboardView'
import { ExpensesPage } from '@/views/ExpensesView'
import { InvestmentsView } from '@/views/InvestmentsView'
import { LockScreen } from '@/views/LockScreen'

type View = LegacyView | 'dashboard' | 'accounts' | 'investments' | 'bitcoin' | 'connections' | 'connect' | 'expenses'

const FULL_VIEWS: Array<{ id: View; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'cashflow', label: 'Cash flow' },
  { id: 'budget', label: 'Budget' },
  { id: 'debt', label: 'Debt' },
  { id: 'credit', label: 'Credit' },
  { id: 'investing', label: 'Investing' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'bitcoin', label: 'Bitcoin' },
  { id: 'connect', label: 'Connect a bank' },
]
const BANK_VIEWS: Array<{ id: View; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'investments', label: 'Investments' },
  { id: 'bitcoin', label: 'Bitcoin' },
  { id: 'connections', label: 'Connections' },
]
const VIEWS = READ_ONLY ? BANK_VIEWS : FULL_VIEWS
const VIEW_KEY = 'levels-v4-view'

function initialView(): View {
  const saved = localStorage.getItem(VIEW_KEY)
  if (saved && VIEWS.some((v) => v.id === saved)) return saved as View
  // View-state migration: old 'bank' -> 'dashboard', old 'connect' -> 'connections'
  if (saved === 'bank') return 'dashboard'
  if (saved === 'connect') return 'connections'
  return READ_ONLY ? 'dashboard' : 'overview'
}

export function App() {
  const [version, setVersion] = useState(0)
  const [view, setView] = useState<View>(initialView)
  const bump = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    onRender(bump)
    onFxChange(bump)
    void load().then(bump)
    void loadSyncSettings().then(bump)
    void loadFx().then(bump)
  }, [bump])

  /* Auto-lock after 15 minutes without input. */
  useEffect(() => {
    let lastActivity = Date.now()
    const touch = () => {
      lastActivity = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'input', 'wheel'] as const
    for (const ev of events) window.addEventListener(ev, touch, { passive: true })
    const id = window.setInterval(() => {
      if (vaultStatus === 'unlocked' && Date.now() - lastActivity > 15 * 60 * 1000) {
        lock()
      }
    }, 30_000)
    return () => {
      for (const ev of events) window.removeEventListener(ev, touch)
      window.clearInterval(id)
    }
  }, [])

  function navigate(next: View) {
    setView(next)
    localStorage.setItem(VIEW_KEY, next)
    window.scrollTo(0, 0)
  }

  const l = linked()
  const privacy = privacyMode()
  const saveLabel =
    saveStatus === 'saving'
      ? 'Saving…'
      : saveStatus === 'offline'
        ? 'Saved on this device only'
        : 'Vault encrypted'

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {vaultStatus !== 'unlocked' ? (
          <LockScreen key={`lock-${vaultStatus}`} />
        ) : (
          <div key="app-shell" data-version={version} className="min-h-screen bg-[#121213] text-foreground flex flex-col md:grid md:grid-cols-[236px_minmax(0,1fr)]">
            {/* Sidebar / Mobile Sticky Top Bar */}
            <aside className="sticky top-0 z-20 md:h-screen flex flex-col gap-3 md:gap-5 px-4 py-2.5 md:px-3.5 md:py-5 bg-[#121213]/92 md:bg-[#121213] backdrop-blur-md border-b border-white/[0.07] md:border-b-0">
            <div className="flex items-center justify-between gap-2 px-1">
              <BrandMark />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => void setPrivacyMode(!privacy)}
                aria-label={privacy ? 'Show financial numbers' : 'Hide financial numbers'}
                title={privacy ? 'Show financial numbers' : 'Hide financial numbers'}
                className="rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-ring"
              >
                {privacy ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
              <div className="flex items-center gap-1.5 md:hidden">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void downloadEncryptedBackup()}
                    aria-label="Encrypted backup"
                    title="Encrypted backup"
                    className="rounded-lg text-muted-foreground hover:text-foreground"
                  >
                    <Download className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => lock()}
                    className="text-muted-foreground hover:text-foreground gap-1.5"
                  >
                    <Lock className="size-3.5" />
                    <span>Lock</span>
                  </Button>
                </div>
              </div>

              <nav aria-label="Sections" className="flex md:flex-col gap-1 overflow-x-auto">
                {VIEWS.map((item) => {
                  const active = view === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-white/[0.08] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_0_0_1px_rgba(255,255,255,0.07)]'
                          : 'text-muted-foreground hover:bg-white/[0.045] hover:text-foreground'
                      }`}
                    >
                      {(
                        item.id === 'dashboard' ? (
                          <Layout className="size-4 shrink-0" />
                        ) : item.id === 'accounts' ? (
                          <Activity className="size-4 shrink-0" />
                        ) : item.id === 'investments' ? (
                          <TrendingUp className="size-4 shrink-0" />
                        ) : item.id === 'bitcoin' ? (
                          <Bitcoin className="size-4 shrink-0" />
                        ) : item.id === 'connections' ? (
                          <Link className="size-4 shrink-0" />
                        ) : item.id === 'expenses' ? (
                          <CreditCard className="size-4 shrink-0" />
                        ) : (
                          <Landmark className="size-4 shrink-0" />
                        ))}
                      <span>{item.label}</span>
                    </button>
                  )
                })}
              </nav>

              <div className="hidden md:grid mt-auto gap-3 rounded-xl bg-white/[0.04] p-3.5 border border-white/[0.07] text-xs">
                {!READ_ONLY && (
                  <div className="space-y-0.5">
                    <div className="text-muted-foreground">Net worth</div>
                    <div className="num text-base font-semibold text-foreground"><MaskedValue value={netWorth(s())} /></div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={saveStatus === 'offline' ? 'text-[#f07a6a]' : 'text-muted-foreground'}>
                    {saveLabel}
                  </span>
                  {l && (
                    <span className="inline-flex items-center gap-1.5 text-[#3ddc7a]">
                      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                      {ago(l.syncedAt)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => lock()}
                    className="flex-1 justify-center bg-white/[0.04] hover:bg-white/[0.08] text-foreground gap-1.5"
                  >
                    <Lock className="size-3.5" />
                    <span>Lock</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void downloadEncryptedBackup()}
                    className="flex-1 justify-center bg-white/[0.04] hover:bg-white/[0.08] text-foreground gap-1.5"
                  >
                    <Download className="size-3.5" />
                    <span>Backup</span>
                  </Button>
                </div>

                <p className="text-[0.74rem] leading-relaxed text-muted-foreground">
                  Local AES-GCM vault. Linked bank data is read-only.
                </p>
              </div>
            </aside>

            {/* Main Obsidian Panel */}
            <div className="md:p-2 md:pl-0 min-w-0 flex-1">
              <main className="ob-window-panel min-h-[calc(100vh-58px)] md:min-h-[calc(100vh-16px)] md:rounded-[18px] px-4 py-6 sm:px-8 sm:py-8">
                <div className="mx-auto max-w-[960px]">
                  {READ_ONLY ? (
                    view === 'dashboard' ? (
                      <DashboardView
                        onOpenAccounts={() => navigate('accounts')}
                        onOpenInvestments={() => navigate('investments')}
                        onOpenBitcoin={() => navigate('bitcoin')}
                        onManageConnections={() => navigate('connections')}
                      />
                    ) : view === 'accounts' ? (
                      <AccountsView />
                    ) :                     view === 'investments' ? (
                      <InvestmentsView onOpenConnections={() => navigate('connections')} />
                    ) : view === 'bitcoin' ? (
                      <BitcoinView />
                    ) : view === 'connections' ? (
                      <ConnectionsView />
                    ) : view === 'expenses' ? (
                      <ExpensesPage />
                    ) : (
                      <LegacyViewHost view={view as LegacyView} version={version} />
                    )
                  ) : (
                    view === 'bitcoin' ? (
                      <BitcoinView />
                    ) : (
                      <LegacyViewHost view={view as LegacyView} version={version} />
                    )
                  )}
                </div>
              </main>
            </div>
          </div>
        )}
      </AnimatePresence>
    </MotionConfig>
  )
}
