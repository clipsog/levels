import { useEffect, useRef, useState } from 'react'
import { CreditCard, Loader2, RefreshCw, Unplug } from 'lucide-react'
import {
  createPlaidLinkToken,
  disconnectPlaid,
  exchangePlaidPublicToken,
  fetchPlaidAutosync,
  fetchPlaidStatus,
  setPlaidAutosync,
  syncPlaid,
  type PlaidAutosync,
  type PlaidStatus,
} from '@/banks'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { ago, linked } from '@/linked'
import { rerender } from '@/store'

/** The single place to connect, reconnect, sync, configure auto-sync, and disconnect Plaid banks. */
export function ConnectionsView() {
  const [plaidStatusData, setPlaidStatusData] = useState<PlaidStatus | null>(null)
  const [plaidBusy, setPlaidBusy] = useState(false)
  const [plaidMsg, setPlaidMsg] = useState('')
  const [plaidError, setPlaidError] = useState('')
  const [plaidAutosync, setPlaidAutosyncState] = useState<PlaidAutosync | null>(null)
  const [autosyncBusy, setAutosyncBusy] = useState(false)
  const plaidScriptLoaded = useRef(false)
  const plaidHandlerRef = useRef<any>(null)
  const l = linked()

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
  }, [])

  async function loadPlaidLinkScript(): Promise<void> {
    if (plaidScriptLoaded.current) return
    return new Promise((resolve, reject) => {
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
            const out = await exchangePlaidPublicToken(publicToken, { name: metadata?.institution?.name, id: metadata?.institution?.institution_id })
            if (!out || !out.access_token) throw new Error('Failed to exchange Plaid public token.')
            setPlaidMsg(`Connected: ${metadata?.institution?.name ?? 'Plaid institution'}`)
            await syncPlaid()
            await loadPlaidStatus()
            rerender()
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

  /** Reconnect an existing Plaid item in update mode: grants missing consent (e.g. investments) without disconnecting. */
  async function reconnectPlaid(itemId: string) {
    setPlaidMsg('')
    setPlaidError('')
    try {
      await loadPlaidLinkScript()
      const r = await createPlaidLinkToken(itemId)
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
            setPlaidMsg(`Reconnected: ${metadata?.institution?.name ?? 'Plaid institution'}`)
            await syncPlaid()
            await loadPlaidStatus()
            rerender()
          } catch (err: any) {
            setPlaidError(err.message || 'Reconnect sync failed.')
          } finally {
            setPlaidBusy(false)
          }
        },
        onExit: (err: any, _metadata: any) => {
          if (err) {
            const code = err.error_code || ''
            const msg = err.error_message || ''
            if (code === 'ITEM_LOGIN_REQUIRED') {
              setPlaidError('Item requires re-auth. Try reconnecting again.')
            } else {
              setPlaidError(msg || 'Plaid Link closed.')
            }
          }
        },
        onEvent: (_eventName: any) => {
          // no-op
        },
      })
      plaidHandlerRef.current = handler
      handler.open()
    } catch (err: any) {
      setPlaidError(err.message || 'Plaid reconnect failed.')
    }
  }

  async function disconnectPlaidItem(itemId: string) {
    setPlaidBusy(true)
    setPlaidError('')
    try {
      const err = await disconnectPlaid(false, itemId)
      if (err) {
        setPlaidError(err)
      } else {
        setPlaidMsg('Plaid item disconnected.')
        await loadPlaidStatus()
        rerender()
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
      await loadPlaidStatus()
      rerender()
    } catch (err: any) {
      setPlaidError(err.message || 'Sync failed.')
    } finally {
      setPlaidBusy(false)
    }
  }

  const itemIds = plaidStatusData?.itemIds ?? []
  const connectedItems = plaidStatusData?.items ?? itemIds.map((itemId) => ({ itemId, institutionName: 'Connected institution', accounts: [] }))
  const anyRunning = plaidBusy || autosyncBusy
  const accounts = l ? l.accounts.filter((a) => a.institutionId === 'plaid') : []

  return (
    <Card className="ob-card-surface py-5 gap-3">
      <CardHeader className="px-5 flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base">Connections</CardTitle>
          <CardDescription className="text-xs mt-0.5">
            Connect and manage bank accounts via Plaid Link (read-only). {plaidStatusData?.configured ? '' : 'Plaid not configured — add client_id/secret to the macOS Keychain (service levels-plaid).'}
          </CardDescription>
        </div>
        {!plaidStatusData?.configured ? null : (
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
        )}
      </CardHeader>
      <CardContent className="px-5">
        {plaidError && <p className="mb-2 text-sm text-[#f07a6a]" role="status">{plaidError}</p>}
        {plaidMsg && <p className="mb-2 text-sm text-[#3ddc7a]" role="status">{plaidMsg}</p>}

        {!plaidStatusData && <p className="text-sm text-muted-foreground">Loading Plaid status…</p>}
        {plaidStatusData && !plaidStatusData.configured && (
          <p className="text-sm text-muted-foreground">
            Not configured. Add Plaid client_id and secret to the macOS Keychain (service <code className="text-xs bg-white/[0.05] px-1 rounded">levels-plaid</code>), then restart Levels.
          </p>
        )}

        {plaidStatusData && plaidStatusData.configured && itemIds.length > 0 && (
          <>
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="text-sm text-foreground">
                {connectedItems.length} connected institution{connectedItems.length === 1 ? '' : 's'} · {accounts.length} account{accounts.length === 1 ? '' : 's'}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={plaidBusy}
                onClick={syncAllPlaid}
                className="shrink-0"
              >
                {plaidBusy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                <span className="ml-1">Sync all</span>
              </Button>
            </div>
            <ul className="divide-y divide-white/[0.07]">
              {connectedItems.map((item) => {
                const label = item.institutionName.replace(/\s*-\s*Personal$/i, '')
                const accNames = item.accounts.map((a) => a.name)
                return (
                  <li key={item.itemId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-foreground truncate">{label}</div>
                      {accNames.length > 0 && (
                        <div className="text-xs text-white/75 truncate mt-0.5">
                          {accNames.join(' · ')}
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground mt-0.5">
                        via Plaid · Synced {l ? ago(l.syncedAt) : 'never'} · {item.accounts.length || accounts.length} account{(item.accounts.length || accounts.length) === 1 ? '' : 's'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={anyRunning}
                        onClick={syncAllPlaid}
                        className="shrink-0 text-[0.75rem] px-2.5"
                      >
                        Sync
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={anyRunning}
                        onClick={() => void reconnectPlaid(item.itemId)}
                        className="shrink-0 text-[0.75rem] px-2.5 text-muted-foreground hover:text-[#4c9bff]"
                        title="Re-link in update mode (grants missing consent, e.g. investments)"
                      >
                        Reconnect
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={anyRunning}
                        aria-label={`Disconnect ${label}`}
                        title={`Disconnect ${label}`}
                        onClick={() => void disconnectPlaidItem(item.itemId)}
                        className="text-muted-foreground hover:text-[#f07a6a]"
                      >
                        <Unplug className="size-3.5" />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>

          </>
        )}
        {plaidStatusData && plaidStatusData.configured && itemIds.length === 0 && (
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
            <span className="text-xs text-muted-foreground">While Levels is open. Off by default.</span>
          </div>
        )}

        <p className="mt-3 text-xs text-muted-foreground">
          Some institutions (e.g. investments-only Canadian banks) may not provide transactions via Plaid. Balances are still shown; a note appears on the bank if transactions are unavailable.
        </p>
      </CardContent>
    </Card>
  )
}
