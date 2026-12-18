import { useState, useEffect, useRef } from 'react'
import { Plus, RefreshCw, Unplug, Key, User, Eye, EyeOff, Loader2, CreditCard } from 'lucide-react'
import { MaskedValue } from '@/components/MaskedValue'
import { connectBank, disconnectBank, syncBank, type BankInfo, fetchKeychainStatus, saveKeychainCredentials, deleteKeychainCredentials, type KeychainStatus, submitTwofaCode, fetchPlaidStatus, createPlaidLinkToken, exchangePlaidPublicToken, syncPlaid, disconnectPlaid, type PlaidStatus, type PlaidAutosync, fetchPlaidAutosync, setPlaidAutosync } from '@/banks'
import { BankMonogram, BetaBadge, useBanks } from '@/components/BankBits'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/obsidian/dialog'
import { Spinner } from '@/components/obsidian/spinner'
import { Input } from '@/components/obsidian/input'
import { ago, linked, loadLinked } from '@/linked'
import { rerender } from '@/store'

/** Connected banks on the Bank page: accounts grouped by bank, last sync, Sync now, Sign in again, Disconnect. */
export function ConnectedBanks({ onConnect }: { onConnect: () => void }) {
  const { banks, refresh } = useBanks()
  const [msg, setMsg] = useState('')
  const [confirming, setConfirming] = useState<BankInfo | null>(null)
  const [removeData, setRemoveData] = useState(false)
  const [busy, setBusy] = useState(false)
  const [keychainDialog, setKeychainDialog] = useState<{ bank: BankInfo; status: KeychainStatus | null } | null>(null)
  const [keychainForm, setKeychainForm] = useState({ username: '', password: '', showPassword: false })
  const [keychainBusy, setKeychainBusy] = useState(false)
  const [twofaDialog, setTwofaDialog] = useState<{ bank: BankInfo } | null>(null)
  const [twofaCode, setTwofaCodeState] = useState('')
  const [twofaBusy, setTwofaBusy] = useState(false)
  const twofaCodeRef = useRef('')

  /* ---------- Plaid Link state ---------- */
  const [plaidStatusData, setPlaidStatusData] = useState<PlaidStatus | null>(null)
  const [plaidBusy, setPlaidBusy] = useState(false)
  const [plaidMsg, setPlaidMsg] = useState('')
  const [plaidError, setPlaidError] = useState('')
  const [plaidAutosync, setPlaidAutosyncState] = useState<PlaidAutosync | null>(null)
  const [autosyncBusy, setAutosyncBusy] = useState(false)
  const plaidScriptLoaded = useRef(false)
  const plaidHandlerRef = useRef<any>(null)
  const l = linked()
  const anyRunning = !!banks?.some((b) => b.running)
  const list = (banks ?? []).filter((b) => b.connected || b.needsSignIn || b.running || b.hasProfile)

  async function act(fn: () => Promise<string | null>) {
    setMsg('')
    const err = await fn()
    if (err) setMsg(err)
    await refresh()
  }

  const twofaBankIdRef = useRef<string | null>(null)

  // Poll for 2FA requests only while a bank is actually syncing.
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function checkTwofa() {
      if (stop || twofaBankIdRef.current) return
      const running = (banks ?? []).find((b) => b.running)
      if (running) {
        try {
          const r = await fetch(`/api/keychain/${encodeURIComponent(running.id)}/twofa`, { headers: { 'x-levels': '1' } })
          const data = await r.json()
          if (data.pending === true && !twofaBankIdRef.current) {
            twofaBankIdRef.current = running.id
            setTwofaDialog({ bank: running })
          }
        } catch {
          // Ignore errors; the next bank poll retries.
        }
      }
      if (!stop) timer = setTimeout(checkTwofa, 2_000)
    }
    checkTwofa()
    return () => {
      stop = true
      if (timer) clearTimeout(timer)
    }
  }, [banks])

  useEffect(() => {
    if (twofaDialog) return
    twofaCodeRef.current = ''
    setTwofaCodeState('')
  }, [twofaDialog])

  useEffect(() => {
    if (!twofaDialog) return
    let stop = false
    const bankId = twofaDialog.bank.id
    async function watch() {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 2_000))
        try {
          const r = await fetch(`/api/keychain/${encodeURIComponent(bankId)}/twofa`, { headers: { 'x-levels': '1' } })
          const data = await r.json()
          // The runner consumed the code (request file deleted) or it timed out.
          if (data.ok && data.pending === false) {
            twofaBankIdRef.current = null
            setTwofaDialog(null)
            break
          }
        } catch {
          // Keep watching while the sync runs.
        }
      }
    }
    void watch()
    return () => {
      stop = true
    }
  }, [twofaDialog])

  /* ---------- Plaid status ---------- */
  async function loadPlaidStatus() {
    try {
      const st = await fetchPlaidStatus()
      setPlaidStatusData(st)
    } catch {
      /* ignore — status stays null */
    }
    try {
      const auto = await fetchPlaidAutosync()
      setPlaidAutosyncState(auto)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void loadPlaidStatus()
  }, [refresh])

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

  async function openKeychainDialog(bank: BankInfo) {
    setKeychainForm({ username: '', password: '', showPassword: false })
    setKeychainBusy(true)
    const status = await fetchKeychainStatus(bank.id)
    setKeychainBusy(false)
    if (status) {
      setKeychainForm({ username: status.username ?? '', password: '', showPassword: false })
    }
    setKeychainDialog({ bank, status })
  }

  async function saveKeychain() {
    const { bank } = keychainDialog!
    const { username, password } = keychainForm
    if (!username || !password) return
    setKeychainBusy(true)
    const err = await saveKeychainCredentials(bank.id, username, password)
    setKeychainBusy(false)
    if (err) {
      setMsg(err)
    } else {
      setMsg(`Credentials saved for ${bank.name}`)
      setKeychainDialog(null)
      await refresh()
    }
  }

  async function deleteKeychain() {
    const { bank } = keychainDialog!
    setKeychainBusy(true)
    const err = await deleteKeychainCredentials(bank.id)
    setKeychainBusy(false)
    if (err) {
      setMsg(err)
    } else {
      setMsg(`Credentials removed for ${bank.name}`)
      setKeychainDialog(null)
      await refresh()
    }
  }

  function onTwofaCodeChange(value: string) {
    const next = value.replace(/\D/g, '').slice(0, 8)
    twofaCodeRef.current = next
    setTwofaCodeState(next)
  }

  async function submitTwofa() {
    const bank = twofaDialog?.bank
    if (!bank) return
    const code = twofaCodeRef.current
    if (!code || !/^\d{4,8}$/.test(code)) return
    setTwofaBusy(true)
    const err = await submitTwofaCode(bank.id, code)
    setTwofaBusy(false)
    if (err) {
      setMsg(err)
    } else {
      setMsg(`2FA code submitted for ${bank.name}`)
      // Keep the dialog open until the runner consumes it (the watcher above
      // closes it); refresh bank status in the meantime.
      await refresh()
    }
  }

  /* ---------- Plaid Link ---------- */
  async function loadPlaidLinkScript() {
    if (plaidScriptLoaded.current) return
    return new Promise<void>((resolve, reject) => {
      const existing = document.getElementById('plaid-link-script')
      if (existing) { plaidScriptLoaded.current = true; resolve(); return }
      const script = document.createElement('script')
      script.id = 'plaid-link-script'
      script.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js'
      script.onload = () => { plaidScriptLoaded.current = true; resolve() }
      script.onerror = () => reject(new Error('Failed to load Plaid Link from CDN.'))
      document.head.appendChild(script)
    })
  }

  async function connectPlaid() {
    setPlaidMsg('')
    setPlaidError('')
    try {
      await loadPlaidLinkScript()
      const r = await createPlaidLinkToken()
      if (!r || !r.link_token) throw new Error('Failed to create Plaid Link token.')
      // @ts-ignore — Plaid is loaded from CDN, not a module.
      const Plaid = (window as any).Plaid
      if (!Plaid) throw new Error('Plaid Link library not available.')
      const handler = Plaid.create({
        token: r.link_token,
        onSuccess: async (publicToken: string, metadata: any) => {
          setPlaidBusy(true)
          try {
            const out = await exchangePlaidPublicToken(publicToken)
            if (!out || !out.access_token) throw new Error('Failed to exchange Plaid public token.')
            setPlaidMsg(`Connected: ${metadata?.institution?.name ?? 'Plaid institution'}`)
            await syncPlaid()
            await refresh()
            await loadPlaidStatus()
          } catch (err: any) {
            setPlaidError(err.message || 'Exchange or sync failed.')
          } finally {
            setPlaidBusy(false)
          }
        },
        onExit: (err: any, _metadata: any) => {
          if (err) {
            const code = err.error_code || ''
            const msg = err.error_message || ''
            if (code === 'INSTITUTION_NOT_SUPPORTED') {
              setPlaidError('This institution is not supported by Plaid in Sandbox mode.')
            } else if (code === 'ITEM_LOGIN_REQUIRED') {
              setPlaidError('Item requires re-auth. Click Connect again to re-link.')
            } else {
              setPlaidError(msg || 'Plaid Link closed.')
            }
          }
        },
        onEvent: (_eventName: any) => {
          // no-op: events handled via onSuccess/onExit
        },
      })
      plaidHandlerRef.current = handler
      handler.open()
    } catch (err: any) {
      setPlaidError(err.message || 'Plaid connect failed.')
    }
  }

  async function disconnectPlaidItem(itemId?: string) {
    setPlaidBusy(true)
    setPlaidError('')
    try {
      const err = await disconnectPlaid(false, itemId)
      if (err) {
        setPlaidError(err)
      } else {
        setPlaidMsg('Plaid item disconnected.')
        await refresh()
        await loadPlaidStatus()
      }
    } finally {
      setPlaidBusy(false)
    }
  }

  async function toggleAutosync() {
    if (!plaidAutosync) return
    setAutosyncBusy(true)
    try {
      const updated = await setPlaidAutosync(!plaidAutosync.enabled)
      if (updated) {
        setPlaidAutosyncState(updated)
        setPlaidMsg(updated.enabled ? 'Auto-resync enabled (every 6h).' : 'Auto-resync disabled.')
      }
    } catch (err: any) {
      setPlaidError(err.message || 'Failed to change auto-resync setting.')
    } finally {
      setAutosyncBusy(false)
    }
  }

  async function syncAllPlaid() {
    setPlaidBusy(true)
    setPlaidError('')
    try {
      const result = await syncPlaid()
      if (!result) throw new Error('Sync returned no result.')
      setPlaidMsg(`Synced: ${result.transactionsAdded} new transactions, ${result.removedTransactions} removed.`)
      await refresh()
      await loadPlaidStatus()
    } catch (err: any) {
      setPlaidError(err.message || 'Sync failed.')
    } finally {
      setPlaidBusy(false)
    }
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
                          aria-label={`Manage Keychain for ${b.name}`}
                          title="Manage saved login (macOS Keychain)"
                          onClick={() => openKeychainDialog(b)}
                          className="text-muted-foreground hover:text-[#4c9bff]"
                        >
                          <Key className="size-4" />
                        </Button>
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
                          <MaskedValue value={a.balance} />
                        </span>
                      </li>
                    ))}
                    {/* Investment positions and recent activity for investment accounts */}
                    {accounts.filter((a) => a.class === 'investment').map((a) => {
                      const positions = (l?.holdings ?? []).filter((h) => h.accountId === a.id)
                      const activity = (l?.transactions ?? []).filter((t) => t.accountId === a.id).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0)).slice(0, 5)
                      const totalValue = positions.reduce((sum, p) => sum + (p.value ?? 0), 0)
                      const totalCost = positions.reduce((sum, p) => sum + (p.cost ?? 0), 0)
                      return (
                        <div key={a.id} className="ml-11 mt-2 border border-white/[0.07] rounded-lg p-3 bg-[#16171a]/50">
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-medium text-foreground">{a.name} — positions</span>
                            <span className={`text-xs font-medium num ${totalValue >= (totalCost || 0) ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>
                              <MaskedValue value={totalValue} /> {totalCost ? `(${((totalValue - totalCost) / totalCost) * 100 >= 0 ? '+' : ''}${((totalValue - totalCost) / totalCost) * 100}%)` : ''}
                            </span>
                          </div>
                          <ul className="grid gap-1 mb-3">
                            {positions.length > 0 ? (
                              positions.map((p) => (
                                <li key={p.id} className="flex items-center justify-between gap-2 text-xs">
                                  <div className="min-w-0 flex-1">
                                    <span className="text-white/80 truncate">{p.ticker ?? p.name}</span>
                                    <span className="text-xs text-muted-foreground truncate">{p.name}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs text-muted-foreground num">{p.qty?.toFixed(4) ?? '—'} @ <MaskedValue value={p.price ?? 0} /></span>
                                    <span className={`text-xs font-medium num ${p.value && p.cost && p.value >= p.cost ? 'text-[#3ddc7a]' : 'text-[#f07a6a]'}`}>
                                      <MaskedValue value={p.value ?? 0} />
                                    </span>
                                  </div>
                                </li>
                              ))
                            ) : (
                              <li className="text-xs text-muted-foreground">No positions yet.</li>
                            )}
                          </ul>
                          {activity.length > 0 && (
                            <>
                              <div className="text-xs font-medium text-foreground mb-1">Recent activity</div>
                              <ul className="grid gap-1">
                                {activity.map((t) => (
                                  <li key={t.id} className="flex items-center justify-between gap-2 text-xs">
                                    <span className="text-xs text-white/75 truncate">{t.date}</span>
                                    <span className="text-xs text-white/80 truncate">{t.merchant || t.name}</span>
                                    <span className={`text-xs font-medium num ${t.amount < 0 ? 'text-[#f07a6a]' : 'text-[#3ddc7a]'}`}>
                                      {t.amount < 0 ? '−' : '+'}<MaskedValue value={Math.abs(t.amount)} />
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </>
                          )}
                          {activity.length === 0 && positions.length > 0 && (
                            <p className="text-xs text-muted-foreground">No recent investment activity.</p>
                          )}
                        </div>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          }          )}
        </ul>

        {/* ---------- Plaid Link connect section ---------- */}
        <div className="pt-4 border-t border-white/[0.07]">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div>
              <CardTitle className="text-sm">Plaid connections</CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Connect bank accounts via Plaid Link (read-only). {plaidStatusData?.configured ? '' : 'Plaid not configured — add client_id/secret to the macOS Keychain (service levels-plaid).'}
              </CardDescription>
            </div>
            {!plaidStatusData?.configured ? null : (
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={plaidBusy}
                  onClick={connectPlaid}
                  className="shrink-0"
                >
                  {plaidBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CreditCard className="size-3.5" />}
                  <span className="ml-1">Connect bank with Plaid</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={plaidBusy || !plaidStatusData?.connected}
                  onClick={syncAllPlaid}
                  className="shrink-0"
                >
                  {plaidBusy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  <span className="ml-1">Sync all</span>
                </Button>
              </div>
            )}
          </div>

          {plaidError && (
            <p className="mb-2 text-sm text-[#f07a6a]" role="status">{plaidError}</p>
          )}
          {plaidMsg && (
            <p className="mb-2 text-sm text-[#3ddc7a]" role="status">{plaidMsg}</p>
          )}

          {!plaidStatusData && (
            <p className="text-sm text-muted-foreground">Loading Plaid status…</p>
          )}
          {plaidStatusData && !plaidStatusData.configured && (
            <p className="text-sm text-muted-foreground">
              Not configured. Add Plaid client_id and secret to the macOS Keychain (service <code className="text-xs bg-white/[0.05] px-1 rounded">levels-plaid</code>), then restart Levels.
            </p>
          )}
          {plaidStatusData && plaidStatusData.configured && plaidStatusData.itemIds && plaidStatusData.itemIds.length > 0 && (
            <ul className="divide-y divide-white/[0.07] mt-2">
              {plaidStatusData.itemIds.map((itemId) => (
                <li key={itemId} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-foreground truncate">Plaid item {itemId.slice(0, 8)}…</div>
                    <div className="text-xs text-muted-foreground">Synced via Plaid API</div>
                  </div>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={plaidBusy}
                    onClick={() => void disconnectPlaidItem(itemId)}
                    className="text-muted-foreground hover:text-[#f07a6a]"
                  >
                    <Unplug className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {plaidStatusData && plaidStatusData.configured && plaidStatusData.itemIds && plaidStatusData.itemIds.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Configured but no items connected yet. Click "Connect bank with Plaid" to add one.
            </p>
          )}

          {plaidStatusData && plaidStatusData.configured && (
            <div className="mt-4 pt-3 border-t border-white/[0.07] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={plaidAutosync?.enabled ?? false}
                  onChange={toggleAutosync}
                  disabled={autosyncBusy || !plaidStatusData.connected}
                  className="accent-[#4c9bff]"
                />
                <span className="text-sm text-foreground">
                  Auto-resync every 6 hours{plaidAutosync?.enabled ? ' (on)' : ' (off)'}
                </span>
                {autosyncBusy && <Loader2 className="size-3.5 animate-spin" />}
              </div>
              <span className="text-xs text-muted-foreground">
                While Levels is open. Off by default.
              </span>
            </div>
          )}

          <p className="mt-3 text-xs text-muted-foreground">
            Some institutions (e.g. investments-only Canadian banks) may not provide transactions via Plaid. Balances are still shown; a note appears on the bank if transactions are unavailable.
          </p>
        </div>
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

      <Dialog
        open={!!keychainDialog}
        onOpenChange={(open) => {
          if (!open && !keychainBusy) setKeychainDialog(null)
        }}
      >
        {keychainDialog && (
          <DialogContent className="bg-[#16171a] border-white/10 text-foreground max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Key className="size-4 text-[#4c9bff]" />
                Keychain credentials
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                Manage macOS Keychain login for {keychainDialog.bank.name}. Credentials are stored securely in the system keychain (service: <code className="text-xs bg-white/[0.05] px-1 rounded">levels-bank-{keychainDialog.bank.id}</code>), never in Levels files or logs.
              </DialogDescription>
            </DialogHeader>
          <div className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Username / Email</label>
              <Input
                type="text"
                value={keychainForm.username}
                onChange={(e) => setKeychainForm({ ...keychainForm, username: e.target.value })}
                placeholder="Email or username"
                disabled={keychainBusy}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Password</label>
              <div className="relative">
                <Input
                  type={keychainForm.showPassword ? 'text' : 'password'}
                  value={keychainForm.password}
                  onChange={(e) => setKeychainForm({ ...keychainForm, password: e.target.value })}
                  placeholder={keychainDialog?.status?.exists ? '•••••••• (leave blank to keep current)' : 'Password'}
                  disabled={keychainBusy}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setKeychainForm((f) => ({ ...f, showPassword: !f.showPassword }))}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={keychainForm.showPassword ? 'Hide password' : 'Show password'}
                >
                  {keychainForm.showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            {keychainDialog.status?.exists && (
              <p className="text-xs text-[#4c9bff] flex items-center gap-1">
                <User className="size-3" />
                Current: <code className="bg-white/[0.05] px-1 rounded">{keychainDialog.status.username}</code>
              </p>
            )}
          </div>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            {keychainDialog.status?.exists && (
              <Button
                type="button"
                variant="destructive"
                disabled={keychainBusy}
                onClick={deleteKeychain}
                className="w-full sm:w-auto"
              >
                <Loader2 className={`size-4 ${keychainBusy ? 'animate-spin' : 'hidden'}`} />
                Remove from Keychain
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={keychainBusy}
              onClick={() => setKeychainDialog(null)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={keychainBusy || !keychainForm.username || !keychainForm.password}
              onClick={saveKeychain}
              className="w-full sm:w-auto"
            >
              <Loader2 className={`size-4 ${keychainBusy ? 'animate-spin' : 'hidden'}`} />
              {keychainDialog.status?.exists ? 'Update' : 'Save'} Credentials
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
      </Dialog>

      <Dialog
        open={!!twofaDialog}
        onOpenChange={(open) => {
          if (!open && !twofaBusy) {
            setTwofaDialog(null)
            twofaCodeRef.current = ''
            setTwofaCodeState('')
          }
        }}
      >
        {twofaDialog && (
          <DialogContent className="bg-[#16171a] border-white/10 text-foreground max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Loader2 className="size-4 text-[#f2b54a] animate-spin" />
                Two-factor authentication
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {twofaDialog.bank.name} requires a 2FA code to complete the sign-in. Enter the code from your authenticator app or SMS.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">2FA Code</label>
                <Input
                  type="text"
                  value={twofaCode}
                  onChange={(e) => onTwofaCodeChange(e.target.value)}
                  placeholder="123456"
                  disabled={twofaBusy}
                  autoFocus
                  maxLength={8}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                The code will be sent to the waiting browser automatically.
              </p>
            </div>
            <DialogFooter className="flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                disabled={twofaBusy}
                onClick={() => { twofaBankIdRef.current = null; setTwofaDialog(null) }}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={twofaBusy || !twofaCode || !/^\d{4,8}$/.test(twofaCode)}
                onClick={submitTwofa}
                className="w-full sm:w-auto"
              >
                <Loader2 className={`size-4 ${twofaBusy ? 'animate-spin' : 'hidden'}`} />
                Submit Code
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Card>
  )
}
