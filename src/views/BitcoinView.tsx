import { useEffect, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import {
  AlertTriangle,
  Bitcoin,
  Check,
  Copy,
  Download,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react'
import {
  addBitcoinWallet,
  btcText,
  clearBitcoinSettings,
  getBitcoinSettings,
  networkText,
  removeBitcoinWallet,
  satsText,
  saveBitcoinSettings,
  saveWalletLabels,
  syncBitcoinWallet,
  type BitcoinSettings,
} from '@/bitcoin'
import { exportBip329, findLabel, parseBip329, setLabel, utxoCoinLabel } from '@/bitcoin-labels.mjs'
import type { LabelError } from '@/bitcoin-labels.mjs'
import { Badge } from '@/components/obsidian/badge'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/obsidian/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/obsidian/empty'
import { Input } from '@/components/obsidian/input'
import { Spinner } from '@/components/obsidian/spinner'
import { ago } from '@/linked'
import { s } from '@/store'
import type { BitcoinNetwork } from '@/state'

const NETWORKS: BitcoinNetwork[] = ['bitcoin', 'testnet', 'testnet4', 'signet', 'regtest']

const fieldClass =
  'w-full rounded-md border border-white/10 bg-white/[0.05] px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-white/35 focus:border-primary'

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <Button type="button" size="sm" variant="outline" disabled={!text} onClick={() => void copy()} aria-label={label}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </Button>
  )
}

function LabelEditor({
  value,
  placeholder,
  onCommit,
}: {
  value: string
  placeholder: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])
  return (
    <Input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() !== value.trim()) onCommit(draft)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      placeholder={placeholder}
      aria-label={placeholder}
      className="h-8 bg-white/[0.045] border-white/[0.08] text-xs"
    />
  )
}

type Tone = 'ok' | 'error' | 'muted'

type Status = { text: string; tone: Tone }

function statusClass(tone: Tone): string {
  if (tone === 'error') return 'text-[#f07a6a]'
  if (tone === 'ok') return 'text-[#3ddc7a]'
  return 'text-muted-foreground'
}

function BackendSettingsCard() {
  const [settings, setSettings] = useState<BitcoinSettings | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>({ text: '', tone: 'muted' })

  useEffect(() => {
    let alive = true
    void getBitcoinSettings().then((r) => {
      if (!alive) return
      if (r.settings) {
        setSettings(r.settings)
        setUrl(r.settings.url ?? '')
      } else if (r.error) {
        setStatus({ text: r.error, tone: 'error' })
      }
    })
    return () => {
      alive = false
    }
  }, [])

  async function onSave(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setStatus({ text: '', tone: 'muted' })
    const r = await saveBitcoinSettings(url)
    setBusy(false)
    if (r.error || !r.settings) {
      setStatus({ text: r.error ?? 'Could not save that Esplora URL.', tone: 'error' })
      return
    }
    setSettings(r.settings)
    setUrl(r.settings.url ?? '')
    setStatus({ text: 'Saved. No backend is contacted until you press Sync on a wallet.', tone: 'ok' })
  }

  async function onClear() {
    setBusy(true)
    setStatus({ text: '', tone: 'muted' })
    const r = await clearBitcoinSettings()
    setBusy(false)
    if (r.error || !r.settings) {
      setStatus({ text: r.error ?? 'Could not clear Bitcoin settings.', tone: 'error' })
      return
    }
    setSettings(r.settings)
    setUrl('')
    setStatus({ text: 'Cleared. Levels will not query any Bitcoin backend.', tone: 'ok' })
  }

  const configured = settings?.configured === true

  return (
    <Card className="ob-card-surface py-5 gap-3">
      <CardHeader className="px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldCheck className="size-4 text-[#3ddc7a]" />
            Bitcoin backend (Esplora)
          </CardTitle>
          <CardDescription className="text-xs mt-1">
            Optional. Save a backend only when you want to sync; the URL is stored in a private local file on this Mac.
          </CardDescription>
        </div>
        <Badge
          variant="outline"
          className={
            configured
              ? 'border-[#3ddc7a]/25 bg-[#2ecc71]/12 text-[#3ddc7a] font-normal shrink-0'
              : 'border-white/10 bg-white/[0.04] text-white/60 font-normal shrink-0'
          }
        >
          {settings === null ? 'Loading…' : configured ? 'Configured' : 'Not configured'}
        </Badge>
      </CardHeader>
      <CardContent className="px-5 space-y-3">
        <form onSubmit={(e) => void onSave(e)} className="flex flex-col sm:flex-row gap-2" autoComplete="off">
          <Input
            type="text"
            inputMode="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://mempool.space/api"
            aria-label="Esplora backend URL"
            className="bg-white/[0.05] border-white/10"
          />
          <div className="flex items-center gap-2 shrink-0">
            <Button type="submit" disabled={busy || !url.trim()}>
              {busy ? <Spinner className="size-4" /> : null}
              Save
            </Button>
            {configured && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void onClear()}>
                Clear
              </Button>
            )}
          </div>
        </form>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Hint: <span className="text-foreground/80">https://mempool.space/api</span> is a public Esplora server. Public
          servers can see the addresses queried, so a self-hosted Bitcoin node is better for privacy. Levels never queries
          any Bitcoin backend until you save a URL and press Sync — and never touches keys or spends funds.
        </p>
        {status.text && (
          <p className={`text-xs ${statusClass(status.tone)}`} role="status" aria-live="polite">
            {status.text}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function AddWalletDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [network, setNetwork] = useState<BitcoinNetwork>('bitcoin')
  const [descriptor, setDescriptor] = useState('')
  const [changeDescriptor, setChangeDescriptor] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) return
    setName('')
    setNetwork('bitcoin')
    setDescriptor('')
    setChangeDescriptor('')
    setBusy(false)
    setError('')
  }, [open])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy || !descriptor.trim()) return
    setBusy(true)
    setError('')
    const r = await addBitcoinWallet({ name, network, descriptor, changeDescriptor })
    setBusy(false)
    if (r.error) {
      setError(r.error)
      return
    }
    if (r.id) onCreated(r.id)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[#16171a] border-white/10 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_28px_64px_-12px_rgba(0,0,0,0.85)]">
        <DialogHeader>
          <DialogTitle>Add watch-only wallet</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Paste a public output descriptor, or a single xpub / ypub / zpub / tpub / vpub. The descriptors are stored only
            in your encrypted vault.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void onSubmit(e)} className="space-y-3" autoComplete="off">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5 text-xs text-muted-foreground">
              <span>Wallet name</span>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Bitcoin wallet"
                className="bg-white/[0.05] border-white/10"
              />
            </label>
            <label className="block space-y-1.5 text-xs text-muted-foreground">
              <span>Network</span>
              <select
                value={network}
                onChange={(e) => setNetwork(e.target.value as BitcoinNetwork)}
                className={fieldClass}
              >
                {NETWORKS.map((n) => (
                  <option key={n} value={n} className="bg-[#16171a] text-foreground">
                    {networkText(n)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1.5 text-xs text-muted-foreground">
            <span>Public descriptor or extended public key</span>
            <textarea
              value={descriptor}
              onChange={(e) => setDescriptor(e.target.value)}
              required
              rows={3}
              spellCheck={false}
              placeholder="wpkh(xpub…/0/*) or zpub… / tpub… / xpub…"
              className={`${fieldClass} font-mono text-xs resize-y`}
            />
          </label>

          <label className="block space-y-1.5 text-xs text-muted-foreground">
            <span>Change descriptor (optional — required for raw xpub/zpub without a scan path)</span>
            <textarea
              value={changeDescriptor}
              onChange={(e) => setChangeDescriptor(e.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="Leave empty to auto-derive /1/* change from a single key"
              className={`${fieldClass} font-mono text-xs resize-y`}
            />
          </label>

          <div className="flex items-start gap-2 rounded-lg border border-[#f2b54a]/20 bg-[#f2b54a]/[0.06] p-3 text-xs text-[#f7c66d]">
            <AlertTriangle className="size-4 shrink-0 mt-0.5" />
            <p>
              Watch-only only. Never paste a seed phrase, WIF or private key — Levels rejects them before saving. Levels
              cannot spend or sign for this wallet.
            </p>
          </div>

          {error && (
            <p className="text-sm text-[#f07a6a]" role="status">
              {error}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !descriptor.trim()}>
              {busy ? <Spinner className="size-4" /> : <Plus className="size-4" />}
              Add watch-only wallet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function WalletDetail({ walletId }: { walletId: string }) {
  const wallet = s().bitcoin.wallets.find((w) => w.id === walletId) ?? null
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncStatus, setSyncStatus] = useState<Status>({ text: '', tone: 'muted' })
  const [importText, setImportText] = useState('')
  const [importErrors, setImportErrors] = useState<LabelError[]>([])
  const [importStatus, setImportStatus] = useState<Status>({ text: '', tone: 'muted' })

  useEffect(() => {
    setSyncStatus({ text: '', tone: 'muted' })
    setImportText('')
    setImportErrors([])
    setImportStatus({ text: '', tone: 'muted' })
  }, [walletId])

  if (!wallet || !wallet.snapshot) {
    return (
      <Card className="ob-card-surface py-6">
        <CardContent className="px-5 text-sm text-muted-foreground">This wallet has no snapshot yet.</CardContent>
      </Card>
    )
  }

  const snap = wallet.snapshot

  function updateLabel(type: 'tx' | 'addr' | 'output', ref: string, value: string) {
    if (!wallet) return
    saveWalletLabels(wallet.id, setLabel(wallet.labels, { type, ref, label: value }))
  }

  async function onSync() {
    if (!wallet || syncBusy) return
    setSyncBusy(true)
    setSyncStatus({ text: 'Syncing with the configured backend…', tone: 'muted' })
    const err = await syncBitcoinWallet(wallet.id)
    setSyncBusy(false)
    setSyncStatus(err ? { text: err, tone: 'error' } : { text: 'Synced just now.', tone: 'ok' })
  }

  function onRemove() {
    if (!wallet) return
    const ok = window.confirm(`Remove "${wallet.name}" from this encrypted vault?`)
    if (!ok) return
    removeBitcoinWallet(wallet.id)
  }

  function onImportLabels() {
    if (!wallet) return
    if (!importText.trim()) return
    const parsed = parseBip329(importText)
    setImportErrors(parsed.errors)
    if (parsed.labels.length) {
      let next = wallet.labels
      for (const label of parsed.labels) next = setLabel(next, label)
      saveWalletLabels(wallet.id, next)
      setImportStatus({
        text: `Imported ${parsed.labels.length} label${parsed.labels.length === 1 ? '' : 's'}${
          parsed.errors.length ? `; ${parsed.errors.length} line${parsed.errors.length === 1 ? '' : 's'} skipped` : ''
        }.`,
        tone: 'ok',
      })
      setImportText('')
    } else {
      setImportStatus({
        text: parsed.errors.length ? 'No labels imported — fix the lines listed below.' : 'Nothing to import.',
        tone: parsed.errors.length ? 'error' : 'muted',
      })
    }
  }

  function onExportLabels() {
    if (!wallet) return
    const text = exportBip329(wallet.labels)
    const blob = new Blob([text], { type: 'application/x-ndjson' })
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    const safeName = wallet.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'wallet'
    link.href = href
    link.download = `levels-bitcoin-labels-${safeName}.jsonl`
    link.click()
    URL.revokeObjectURL(href)
  }

  const receiveLabel = findLabel(wallet.labels, 'addr', snap.nextReceive.address) ?? ''

  return (
    <div className="space-y-4">
      <Card className="ob-card-surface py-5 gap-4">
        <CardHeader className="px-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Wallet className="size-4 text-[#f7931a] shrink-0" />
              <CardTitle className="text-base truncate">{wallet.name}</CardTitle>
              <Badge variant="outline" className="border-white/10 bg-white/[0.04] text-white/60 font-normal">
                {networkText(wallet.network)}
              </Badge>
              <Badge variant="outline" className="border-[#f7931a]/25 bg-[#f7931a]/10 text-[#f7b267] font-normal">
                Watch-only
              </Badge>
            </div>
            <CardDescription className="text-xs">
              {wallet.lastSyncedAt ? `Last synced ${ago(wallet.lastSyncedAt)}` : 'Not synced yet — press Sync after saving a backend URL'}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" size="sm" disabled={syncBusy} onClick={() => void onSync()}>
              {syncBusy ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
              {syncBusy ? 'Syncing…' : 'Sync'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onRemove}
              aria-label="Remove watch-only wallet"
              title="Remove watch-only wallet"
              className="text-muted-foreground hover:text-[#f07a6a]"
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="px-5 space-y-4">
          {syncStatus.text && (
            <p className={`text-xs ${statusClass(syncStatus.tone)}`} role="status" aria-live="polite">
              {syncStatus.text}
            </p>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              ['Confirmed', snap.balance.confirmed],
              ['Pending', snap.balance.pending],
              ['Immature', snap.balance.immature],
              ['Total', snap.balance.total],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-3">
                <div className="text-[0.7rem] uppercase tracking-wide text-muted-foreground">{label}</div>
                <div className="num text-base font-semibold text-foreground mt-0.5">{satsText(Number(value))}</div>
              </div>
            ))}
          </div>
          <div className="text-xs text-muted-foreground">
            Total balance: <span className="num text-foreground/85">{btcText(snap.balance.total)} BTC</span> · watch-only
            self-custody (no price conversion)
          </div>

          <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-muted-foreground">
                Next fresh receive address · index {snap.nextReceive.index}
              </div>
              <CopyButton text={snap.nextReceive.address} label="Copy receive address" />
            </div>
            <div className="num break-all font-mono text-sm text-foreground">
              {snap.nextReceive.address || '—'}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="text-xs text-muted-foreground shrink-0">Address label</span>
              <LabelEditor
                value={receiveLabel}
                placeholder="Label this receive address"
                onCommit={(value) => updateLabel('addr', snap.nextReceive.address, value)}
              />
            </div>
            <p className="text-[0.72rem] text-muted-foreground">
              Use a fresh address for every incoming payment. The descriptor and any labels stay in your encrypted vault.
            </p>
          </div>

          {snap.reused.length > 0 && (
            <div className="rounded-xl border border-[#f2b54a]/25 bg-[#f2b54a]/[0.05] p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-[#f7c66d]">
                <AlertTriangle className="size-4 shrink-0" />
                Reused addresses detected
              </div>
              <p className="text-xs text-muted-foreground">
                More than one output paid to the same address. When receiving, use a fresh address instead of reusing one.
              </p>
              <ul className="divide-y divide-white/[0.06]">
                {snap.reused.map((r) => (
                  <li key={`${r.keychain}:${r.index}`} className="py-2 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                      <span className="num break-all font-mono text-foreground/85">{r.address}</span>
                      <span className="text-[#f7c66d] shrink-0">
                        {r.count} outputs · {r.keychain} #{r.index}
                      </span>
                    </div>
                    <LabelEditor
                      value={findLabel(wallet.labels, 'addr', r.address) ?? ''}
                      placeholder="Label this reused address"
                      onCommit={(value) => updateLabel('addr', r.address, value)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="ob-card-surface py-5 gap-3">
        <CardHeader className="px-5">
          <CardTitle className="text-base">UTXOs</CardTitle>
          <CardDescription className="text-xs">
            {snap.utxos.length === 0
              ? 'No unspent outputs yet. Press Sync to refresh from your configured backend.'
              : `${snap.utxos.length} unspent output${snap.utxos.length === 1 ? '' : 's'} · coin labels use output ref txid:vout`}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-5">
          {snap.utxos.length > 0 && (
            <ul className="divide-y divide-white/[0.07]">
              {snap.utxos.map((u) => {
                const coinLabel = utxoCoinLabel(wallet.labels, u)
                const outputLabel = findLabel(wallet.labels, 'output', `${u.txid}:${u.vout}`) ?? ''
                return (
                  <li key={u.outpoint} className="py-3 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="min-w-0 space-y-0.5">
                        <div className="num text-sm font-semibold text-foreground">{satsText(u.valueSats)}</div>
                        <div className="num text-[0.72rem] font-mono text-muted-foreground break-all">
                          {u.txid}:{u.vout}
                        </div>
                        {u.address && (
                          <div className="num text-[0.72rem] font-mono text-muted-foreground break-all">{u.address}</div>
                        )}
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          u.confirmed
                            ? 'border-[#3ddc7a]/25 bg-[#2ecc71]/12 text-[#3ddc7a] font-normal shrink-0'
                            : 'border-[#f2b54a]/25 bg-[#f2b54a]/12 text-[#f7c66d] font-normal shrink-0'
                        }
                      >
                        {u.confirmed ? 'Confirmed' : 'Pending'}
                      </Badge>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <span className="text-xs text-muted-foreground shrink-0">
                        {coinLabel ? `Coin label: ${coinLabel}` : 'No coin label'} · {u.keychain} #{u.index}
                      </span>
                      <LabelEditor
                        value={outputLabel}
                        placeholder="Override coin label (txid:vout)"
                        onCommit={(value) => updateLabel('output', `${u.txid}:${u.vout}`, value)}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="ob-card-surface py-5 gap-3">
        <CardHeader className="px-5">
          <CardTitle className="text-base">Transactions</CardTitle>
          <CardDescription className="text-xs">
            {snap.txs.length === 0 ? 'No wallet transactions yet.' : `${snap.txs.length} wallet transaction${snap.txs.length === 1 ? '' : 's'} · BIP-329 tx labels`}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-5">
          {snap.txs.length > 0 && (
            <ul className="divide-y divide-white/[0.07]">
              {snap.txs.map((t) => (
                <li key={t.txid} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="num text-[0.78rem] font-mono text-foreground/85 break-all">{t.txid}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {t.confirmed
                          ? `Confirmed${t.height != null ? ` · block ${t.height}` : ''}`
                          : 'Pending'}
                        {t.time != null ? ` · ${new Date(t.time * 1000).toLocaleDateString('en-CA')}` : ''}
                      </div>
                    </div>
                    <div
                      className={`num text-sm font-semibold shrink-0 ${
                        t.netSats >= 0 ? 'text-[#3ddc7a]' : 'text-foreground'
                      }`}
                    >
                      {t.netSats > 0 ? '+' : ''}
                      {satsText(t.netSats)}
                    </div>
                  </div>
                  <LabelEditor
                    value={findLabel(wallet.labels, 'tx', t.txid) ?? ''}
                    placeholder="Label this transaction"
                    onCommit={(value) => updateLabel('tx', t.txid, value)}
                  />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="ob-card-surface py-5 gap-3">
        <CardHeader className="px-5">
          <CardTitle className="text-base">BIP-329 labels</CardTitle>
          <CardDescription className="text-xs">
            Import or export labels as newline-delimited JSON. Supports tx, addr and output (txid:vout) labels; labels are
            stored in the encrypted vault.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-5 space-y-3">
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder={'{"type":"tx","ref":"…","label":"Koho withdrawal"}\n{"type":"addr","ref":"bc1…","label":"Savings receive"}'}
            aria-label="BIP-329 labels to import"
            className={`${fieldClass} font-mono text-xs resize-y`}
          />
          <div className="flex items-center gap-2 flex-wrap">
            <Button type="button" size="sm" disabled={!importText.trim()} onClick={onImportLabels}>
              <Upload className="size-3.5" />
              Import labels
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={wallet.labels.length === 0} onClick={onExportLabels}>
              <Download className="size-3.5" />
              Export labels
            </Button>
            <span className="text-xs text-muted-foreground">
              {wallet.labels.length} saved label{wallet.labels.length === 1 ? '' : 's'}
            </span>
          </div>
          {importStatus.text && (
            <p className={`text-xs ${statusClass(importStatus.tone)}`} role="status" aria-live="polite">
              {importStatus.text}
            </p>
          )}
          {importErrors.length > 0 && (
            <ul className="rounded-lg border border-[#f07a6a]/20 bg-[#f07a6a]/[0.05] p-3 space-y-1 text-xs text-[#f7a297]">
              {importErrors.map((err, i) => (
                <li key={`${err.line}-${i}`}>
                  Line {err.line}: {err.reason}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export function BitcoinView() {
  const wallets = s().bitcoin.wallets
  const [setupOpen, setSetupOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(wallets[0]?.id ?? null)

  useEffect(() => {
    if (selectedId && wallets.some((w) => w.id === selectedId)) return
    setSelectedId(wallets[0]?.id ?? null)
  }, [selectedId, wallets])

  const activeId = selectedId && wallets.some((w) => w.id === selectedId) ? selectedId : (wallets[0]?.id ?? null)

  return (
    <motion.div
      key="bitcoin-view"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-5"
    >
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 tabIndex={-1} className="text-[1.85rem] font-semibold tracking-[-0.025em] text-foreground outline-none">
            Bitcoin
          </h1>
          <p className="text-sm text-muted-foreground">
            Self-custody · watch-only. Public descriptors only live in your encrypted vault; Levels never holds keys or
            spends.
          </p>
        </div>
        <Button type="button" onClick={() => setSetupOpen(true)} className="shrink-0 self-start sm:self-auto">
          <Plus className="size-4" />
          Add wallet
        </Button>
      </header>

      <BackendSettingsCard />

      {wallets.length > 0 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Watch-only wallets">
          {wallets.map((w) => {
            const active = w.id === activeId
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedId(w.id)}
                className={`inline-flex items-center gap-2 rounded-[10px] px-3.5 py-2 text-sm font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-white/[0.08] text-foreground border-white/[0.12]'
                    : 'bg-white/[0.02] text-muted-foreground border-white/[0.06] hover:bg-white/[0.05] hover:text-foreground'
                }`}
              >
                <Bitcoin className="size-4 text-[#f7931a] shrink-0" />
                <span className="truncate max-w-[12rem]">{w.name}</span>
                <span className="text-[0.7rem] text-muted-foreground shrink-0">{networkText(w.network)}</span>
              </button>
            )
          })}
        </div>
      )}

      {wallets.length === 0 ? (
        <Card className="ob-card-surface">
          <CardContent className="py-6">
            <Empty className="border border-dashed border-white/10">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="bg-[#f7931a]/10 text-[#f7931a]">
                  <Bitcoin className="size-5" />
                </EmptyMedia>
                <EmptyTitle>No watch-only Bitcoin wallets yet</EmptyTitle>
                <EmptyDescription>
                  Add a public descriptor or extended public key to watch balances, receive addresses, UTXOs and labels.
                  Setup works offline — no Bitcoin backend is contacted until you save one and press Sync.
                </EmptyDescription>
              </EmptyHeader>
              <div className="mt-4">
                <Button type="button" onClick={() => setSetupOpen(true)}>
                  <Plus className="size-4" />
                  Add watch-only wallet
                </Button>
              </div>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        activeId && <WalletDetail key={activeId} walletId={activeId} />
      )}

      <AddWalletDialog open={setupOpen} onOpenChange={setSetupOpen} onCreated={(id) => setSelectedId(id)} />
    </motion.div>
  )
}
