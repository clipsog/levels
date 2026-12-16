import { useEffect, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import {
  AlertTriangle,
  Bitcoin,
  Check,
  Copy,
  Download,
  Film,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  Wallet,
} from 'lucide-react'
import { splitQRs, renderQRImage } from 'bbqr'
import {
  addBitcoinWallet,
  btcText,
  buildBitcoinSend,
  broadcastBitcoinSend,
  clearBitcoinSettings,
  getBitcoinFeeEstimates,
  getBitcoinSettings,
  networkText,
  removeBitcoinWallet,
  satsText,
  saveBitcoinSettings,
  saveWalletLabels,
  syncBitcoinWallet,
  type BitcoinSettings,
  type BitcoinSendDraft,
  verifyBitcoinSignedSend,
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
  const [network, setNetwork] = useState<BitcoinNetwork>('signet')
  const [descriptor, setDescriptor] = useState('')
  const [changeDescriptor, setChangeDescriptor] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) return
    setName('')
    setNetwork('signet')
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

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function SendDialog({
  open,
  onOpenChange,
  walletId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  walletId: string
}) {
  const wallet = s().bitcoin.wallets.find((w) => w.id === walletId) ?? null
  const snap = wallet?.snapshot ?? null
  if (!wallet || !snap) return null
  const sendWalletId = wallet.id
  const [settings, setSettings] = useState<BitcoinSettings | null>(null)
  const [stage, setStage] = useState<'compose' | 'review' | 'sign' | 'confirm' | 'done' | null>(null)
  const [recipients, setRecipients] = useState<{ address: string; amountSats: number }[]>([])
  const [addressInput, setAddressInput] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [selectedOutpoints, setSelectedOutpoints] = useState<string[]>([])
  const [feeRateInput, setFeeRateInput] = useState('')
  const [selectedRate, setSelectedRate] = useState<{ blocks: number; satPerVb: number } | null>(null)
  const [suggestedRates, setSuggestedRates] = useState<{ blocks: number; satPerVb: number }[]>([])
  const [buildBusy, setBuildBusy] = useState(false)
  const [verifyBusy, setVerifyBusy] = useState(false)
  const [broadcastBusy, setBroadcastBusy] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerError, setScannerError] = useState('')
  const [draft, setDraft] = useState<BitcoinSendDraft | null>(null)
  const [signedPsbtBase64, setSignedPsbtBase64] = useState('')
  const [verified, setVerified] = useState(false)
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null)
  const [qrParts, setQrParts] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    let alive = true
    getBitcoinSettings().then((r) => {
      if (!alive) return
      setSettings(r.settings ?? null)
    })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!open || !settings?.configured) {
      setSuggestedRates([])
      return
    }
    let alive = true
    getBitcoinFeeEstimates().then((r) => {
      if (!alive) return
      if (r.rates) setSuggestedRates(r.rates)
    })
    return () => { alive = false }
  }, [open, settings])

  useEffect(() => {
    if (!open) {
      setStage(null)
      setRecipients([])
      setAddressInput('')
      setAmountInput('')
      setSelectedOutpoints([])
      setFeeRateInput('')
      setSelectedRate(null)
      setDraft(null)
      setSignedPsbtBase64('')
      setVerified(false)
      setQrImageUrl(null)
      setQrParts(null)
        setError('')
    }
  }, [open])

  useEffect(() => {
    return () => {
      if (qrImageUrl) URL.revokeObjectURL(qrImageUrl)
    }
  }, [qrImageUrl])

  useEffect(() => {
    if (!scannerOpen || !videoRef.current) return
    let active = true
    let controls: { stop: () => void } | null = null
    let stream: MediaStream | null = null
    async function start() {
      try {
        setScannerError('')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        const reader = new BrowserQRCodeReader()
        controls = await reader.decodeFromVideoElement(video, (result, error) => {
          if (!active) return
          if (result) {
            setSignedPsbtBase64(result.getText().trim())
            controls?.stop()
            setScannerOpen(false)
          } else if (error) {
            setScannerError(String(error?.message ?? 'Could not scan that QR code.'))
          }
        })
      } catch (err) {
        setScannerError(String((err as Error)?.message ?? 'Could not start the QR scanner.'))
      }
    }
    start()
    return () => {
      active = false
      controls?.stop()
      if (stream) stream.getTracks().forEach((track) => track.stop())
      const video = videoRef.current
      if (video) video.srcObject = null
    }
  }, [scannerOpen])

  const utxos = snap?.utxos ?? []
  const isOutpointSelected = (outpoint: string) => selectedOutpoints.includes(outpoint)
  const toggleOutpoint = (outpoint: string) => {
    setSelectedOutpoints((prev) => (prev.includes(outpoint) ? prev.filter((o) => o !== outpoint) : [...prev, outpoint]))
  }
  const feeRate = selectedRate ? selectedRate.satPerVb : Number(feeRateInput)
  const validFeeRate = Number.isFinite(feeRate) && feeRate > 0
  const validRecipients = recipients.length > 0 && recipients.every((r) => r.address.trim() && Number.isSafeInteger(r.amountSats) && r.amountSats > 0)
  const mainnetSendAllowed = settings?.allowMainnetSend === true
  const mainnetBlocked = wallet?.network === 'bitcoin' && !mainnetSendAllowed

  function addRecipient(e: FormEvent) {
    e.preventDefault()
    if (buildBusy || !addressInput.trim()) return
    const amount = Number(amountInput)
    if (!Number.isSafeInteger(amount) || amount <= 0) return
    setRecipients([...recipients, { address: addressInput.trim(), amountSats: amount }])
    setAddressInput('')
    setAmountInput('')
  }

  function removeRecipient(index: number) {
    setRecipients(recipients.filter((_, i) => i !== index))
  }

  async function onBuild() {
    setError('')
    if (!validRecipients) { setError('Add at least one valid recipient and amount.'); return }
    if (!validFeeRate) { setError('Enter a fee rate greater than zero.'); return }
    if (mainnetBlocked) { setError('Mainnet sending is disabled. Enable it in Bitcoin settings first.'); return }
    setBuildBusy(true)
    const r = await buildBitcoinSend(sendWalletId, {
      recipients,
      selectedOutpoints: selectedOutpoints.length ? selectedOutpoints : null,
      feeRateSatVb: feeRate,
    })
    setBuildBusy(false)
    if (r.error || !r.draft) { setError(r.error ?? 'Could not build that transaction.'); return }
    setDraft(r.draft)
    setStage('review')
  }

  function copyDraft() {
    if (!draft) return
    void navigator.clipboard.writeText(draft.psbtBase64)
  }

  function downloadDraft() {
    if (!draft) return
    const blob = new Blob([draft.psbtBase64], { type: 'text/plain' })
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = 'levels-bitcoin-psbt.txt'
    link.click()
    URL.revokeObjectURL(href)
  }

  async function onGenerateQr() {
    if (!draft) return
    setError('')
    try {
      const bytes = base64ToBytes(draft.psbtBase64)
      const { parts, version } = splitQRs(bytes, 'P')
      const buffer = await renderQRImage(parts, version, { mode: 'animated', frameDelay: 250, scale: 4, margin: 4 })
      const blob = new Blob([buffer], { type: 'image/png' })
      setQrImageUrl(URL.createObjectURL(blob))
      setQrParts(parts)
    } catch {
      setError('Could not render the QR code.')
    }
  }

  function onSignedFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setSignedPsbtBase64(typeof reader.result === 'string' ? reader.result.trim() : '')
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  async function onVerifySigned() {
    setError('')
    if (!draft || !signedPsbtBase64) return
    setVerifyBusy(true)
    const r = await verifyBitcoinSignedSend(sendWalletId, { txid: draft.txid, psbtBase64: draft.psbtBase64 }, signedPsbtBase64)
    setVerifyBusy(false)
    if (r.error || !r.txid) { setError(r.error ?? 'Could not verify that signed PSBT.'); return }
    setVerified(true)
    setStage('confirm')
  }

  async function onBroadcast() {
    setError('')
    if (!draft || !signedPsbtBase64 || !verified) return
    setBroadcastBusy(true)
    const r = await broadcastBitcoinSend(sendWalletId, draft, signedPsbtBase64)
    setBroadcastBusy(false)
    if (r.error || !r.txid) { setError(r.error ?? 'Could not broadcast that transaction.'); return }
    setStage('done')
  }

  const changeOutput = draft?.outputs.find((o) => o.role === 'change')
  const recipientOutputs = draft?.outputs.filter((o) => o.role === 'recipient') ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[#16171a] border-white/10 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_28px_64px_-12px_rgba(0,0,0,0.85)]">
        <DialogHeader>
          <DialogTitle>Send Bitcoin</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Levels is watch-only. Build an unsigned PSBT here, sign it externally, then import the signed PSBT and confirm broadcast.
          </DialogDescription>
        </DialogHeader>
        <div className="px-5 pb-4 space-y-4">
          {stage === null || stage === 'compose' ? (
            <>
              <div className="rounded-lg border border-[#f2b54a]/20 bg-[#f2b54a]/[0.06] p-3 space-y-2 text-xs text-[#f7c66d]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p>Never paste a seed phrase or private key. Levels cannot sign for this wallet.</p>
                </div>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p>
                    Public Esplora backends can see the addresses you query. Save a backend only when you want to sync, and
                    prefer a self-hosted node for privacy.
                  </p>
                </div>
                {mainnetBlocked && (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                    <p>Mainnet sending is disabled. Enable it in Bitcoin settings before building a mainnet transaction.</p>
                  </div>
                )}
              </div>
              <form onSubmit={addRecipient} className="space-y-3" autoComplete="off">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1.5 text-xs text-muted-foreground">
                    <span>Recipient address</span>
                    <Input
                      value={addressInput}
                      onChange={(e) => setAddressInput(e.target.value)}
                      placeholder="bc1…"
                      className="bg-white/[0.05] border-white/10"
                    />
                  </label>
                  <label className="block space-y-1.5 text-xs text-muted-foreground">
                    <span>Amount (sats)</span>
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="10000"
                      className="bg-white/[0.05] border-white/10"
                    />
                  </label>
                </div>
                <div className="flex items-end gap-2">
                  <Button type="submit" disabled={buildBusy || !addressInput.trim() || !Number.isSafeInteger(Number(amountInput)) || Number(amountInput) <= 0}>
                    Add recipient
                  </Button>
                </div>
              </form>
              {recipients.length > 0 && (
                <ul className="divide-y divide-white/[0.07]">
                  {recipients.map((r, i) => (
                    <li key={String(i)} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2 flex-wrap">
                      <div className="min-w-0 space-y-0.5">
                        <div className="num break-all font-mono text-sm text-foreground/85">{r.address}</div>
                        <div className="num text-sm font-semibold text-foreground">{satsText(r.amountSats)}</div>
                      </div>
                      <Button type="button" variant="destructive" size="sm" onClick={() => removeRecipient(i)}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {utxos.length > 0 && (
                <details className="rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-2">
                  <summary className="cursor-pointer text-xs font-medium text-foreground">Coin control</summary>
                  <ul className="divide-y divide-white/[0.06] mt-2 space-y-1.5">
                    {utxos.map((u) => (
                      <li key={u.outpoint} className="flex items-center justify-between gap-2 flex-wrap text-xs">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isOutpointSelected(u.outpoint)}
                            onChange={() => toggleOutpoint(u.outpoint)}
                            className="rounded border-white/10 bg-white/[0.02] text-primary"
                          />
                          <span className="truncate">{u.outpoint}</span>
                        </label>
                        <div className="min-w-0 space-y-0.5">
                          <div className="num break-all font-mono text-foreground/85">{u.txid}:{u.vout}</div>
                          <div className="num text-sm font-semibold text-foreground">{satsText(u.valueSats)}</div>
                          <div className="text-[0.65rem] text-muted-foreground">{u.keychain} #{u.index}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">Fee rate (sat/vB)</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setSelectedRate(null)}>
                    Manual
                  </Button>
                </div>
                {suggestedRates.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {suggestedRates.map((rate) => (
                      <Button
                        key={`${rate.blocks}-${rate.satPerVb}`}
                        type="button"
                        size="sm"
                        variant={selectedRate?.satPerVb === rate.satPerVb ? 'default' : 'outline'}
                        onClick={() => setSelectedRate(rate)}
                      >
                        {rate.blocks} blocks · {rate.satPerVb} sat/vB
                      </Button>
                    ))}
                  </div>
                )}
                <label className="block space-y-1 text-xs text-muted-foreground">
                  <span>Or enter manually</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={feeRateInput}
                    onChange={(e) => { setFeeRateInput(e.target.value); setSelectedRate(null) }}
                    placeholder="5"
                    className="bg-white/[0.05] border-white/10 w-24"
                  />
                </label>
                <p className="text-[0.65rem] text-muted-foreground">
                  {validFeeRate ? `${Math.round(feeRate)} sat/vB` : 'Enter a fee rate above.'}
                </p>
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant="outline" disabled={buildBusy || !validRecipients || !validFeeRate || mainnetBlocked} onClick={() => setStage(null)}>
                  Cancel
                </Button>
                <Button type="button" disabled={buildBusy || !validRecipients || !validFeeRate || mainnetBlocked} onClick={onBuild}>
                  {buildBusy ? <Spinner className="size-4" /> : null}
                  Build unsigned PSBT
                </Button>
              </div>
              {error && <p className="text-sm text-[#f07a6a]" role="status">{error}</p>}
            </>
          ) : stage === 'review' ? (
            <>
              <div className="rounded-lg border border-[#3ddc7a]/20 bg-[#2ecc71]/[0.06] p-3 space-y-2 text-xs text-[#3ddc7a]">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="size-4 shrink-0 mt-0.5" />
                  <p>Review the transaction before signing. Do not broadcast until you have verified the signed PSBT.</p>
                </div>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p>Change is sent to a fresh internal address. Do not reuse addresses.</p>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Network</span>
                  <span className="text-foreground">{wallet.network}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Reviewed transaction id</span>
                  <span className="num break-all font-mono text-foreground/85">{draft?.txid ?? '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Fee</span>
                  <span className="num font-semibold text-foreground">{draft ? satsText(draft.feeSats) : '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Fee rate</span>
                  <span className="num font-semibold text-foreground">{draft ? `${draft.feeRateSatVb} sat/vB` : '—'}</span>
                </div>
              </div>
              <ul className="divide-y divide-white/[0.07] max-h-60 overflow-y-auto">
                {recipientOutputs.map((o) => (
                  <li key={String(o.vout)} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2 flex-wrap text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <div className="num break-all font-mono text-foreground/85">{o.address ?? '—'}</div>
                      <div className="num font-semibold text-foreground">{satsText(o.amountSats)}</div>
                    </div>
                    <span className="text-[0.65rem] text-muted-foreground shrink-0">vout {o.vout}</span>
                  </li>
                ))}
                {changeOutput && (
                  <li className="py-2 flex items-center justify-between gap-2 flex-wrap text-sm">
                    <div className="min-w-0 space-y-0.5">
                      <div className="num break-all font-mono text-foreground/85">{changeOutput.address ?? '—'}</div>
                      <div className="num font-semibold text-foreground">{satsText(changeOutput.amountSats)}</div>
                    </div>
                    <span className="text-[0.65rem] text-muted-foreground shrink-0">change · vout {changeOutput.vout}</span>
                  </li>
                )}
              </ul>
              <div className="space-y-3">
                <label className="block text-xs text-muted-foreground">Unsigned PSBT</label>
                <textarea
                  value={draft?.psbtBase64 ?? ''}
                  readOnly
      rows={4}
      spellCheck={false}
      placeholder="PSBT will appear here after build."
      className={`${fieldClass} font-mono text-xs`}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={!draft} onClick={copyDraft}>
                    <Copy className="size-3.5" />
                    Copy PSBT
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={!draft} onClick={downloadDraft}>
                    <Download className="size-3.5" />
                    Download PSBT
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={!draft} onClick={onGenerateQr}>
                    <Film className="size-3.5" />
                    Show BBQr QR
                  </Button>
                </div>
                {qrImageUrl && (
                  <div className="rounded-lg border border-white/10 p-3 text-center">
                    <img src={qrImageUrl} alt="BBQr PSBT QR" className="max-w-[220px] mx-auto" />
                    <p className="text-[0.65rem] text-muted-foreground mt-2">{qrParts?.length ?? 0} QR part{qrParts?.length === 1 ? '' : 's'}</p>
                  </div>
                )}
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant="outline" onClick={() => setStage('compose')}>
                  Back to compose
                </Button>
                <Button type="button" variant="outline" onClick={() => setStage('sign')}>
                  I have signed this PSBT externally
                </Button>
              </div>
              {error && <p className="text-sm text-[#f07a6a]" role="status">{error}</p>}
            </>
          ) : stage === 'sign' ? (
            <>
              <div className="rounded-lg border border-[#f2b54a]/20 bg-[#f2b54a]/[0.06] p-3 space-y-2 text-xs text-[#f7c66d]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p>Paste the signed PSBT returned by your hardware wallet or external signer. Do not share it with untrusted parties.</p>
                </div>
              </div>
              <label className="block text-xs text-muted-foreground">Signed PSBT</label>
              <textarea
                value={signedPsbtBase64}
                onChange={(e) => setSignedPsbtBase64(e.target.value.trim())}
                rows={6}
                spellCheck={false}
                placeholder="cHNidP…"
                className={`${fieldClass} font-mono text-xs`}
              />
              <div className="flex items-center gap-2 flex-wrap">
                <label htmlFor="signed-psbt-file" className="flex items-center gap-2 cursor-pointer">
                  <Button type="button" size="sm">
                    <Upload className="size-3.5" />
                    Import file
                  </Button>
                </label>
                <input
                  id="signed-psbt-file"
                  type="file"
                  accept=".psbt,.txt,.json"
                  className="hidden"
                  onChange={onSignedFile}
                />
                <Button type="button" variant="outline" size="sm" onClick={() => setScannerOpen(true)}>
                  <Video className="size-3.5" />
                  Scan signed PSBT QR
                </Button>
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant="outline" onClick={() => setStage('review')}>
                  Back to review
                </Button>
                <Button type="submit" disabled={verifyBusy || !draft || !signedPsbtBase64} onClick={onVerifySigned}>
                  {verifyBusy ? <Spinner className="size-4" /> : <Check className="size-4" />}
                  Verify signed PSBT
                </Button>
              </div>
              {scannerOpen && (
                <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-2">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-48 h-32 rounded-md border border-white/10 bg-black"
                  />
                  {scannerError && <p className="text-sm text-[#f07a6a]">{scannerError}</p>}
                  <Button type="button" variant="outline" size="sm" onClick={() => setScannerOpen(false)}>
                    Stop scanner
                  </Button>
                </div>
              )}
              {error && <p className="text-sm text-[#f07a6a]" role="status">{error}</p>}
            </>
          ) : stage === 'confirm' ? (
            <>
              <div className="rounded-lg border border-[#f2b54a]/20 bg-[#f2b54a]/[0.06] p-3 space-y-2 text-xs text-[#f7c66d]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <p>Confirming will broadcast the signed transaction to the configured Esplora backend. It cannot be undone.</p>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Transaction to broadcast</span>
                  <span className="num break-all font-mono text-foreground/85">{draft?.txid ?? '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Fee</span>
                  <span className="num font-semibold text-foreground">{draft ? satsText(draft.feeSats) : '—'}</span>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant="outline" onClick={() => setStage('sign')}>
                  Back to sign
                </Button>
                <Button type="button" disabled={broadcastBusy || !verified} onClick={onBroadcast}>
                  {broadcastBusy ? <Spinner className="size-4" /> : null}
                  Confirm broadcast
                </Button>
              </div>
              {error && <p className="text-sm text-[#f07a6a]" role="status">{error}</p>}
            </>
          ) : (
            <>
              <div className="rounded-lg border border-[#3ddc7a]/20 bg-[#2ecc71]/[0.06] p-3 space-y-2 text-xs text-[#3ddc7a]">
                <div className="flex items-start gap-2">
                  <Check className="size-4 shrink-0 mt-0.5" />
                  <p>Transaction broadcast accepted by the backend.</p>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Broadcast transaction id</span>
                  <span className="num break-all font-mono text-foreground/85">{draft?.txid ?? '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">Fee</span>
                  <span className="num font-semibold text-foreground">{draft ? satsText(draft.feeSats) : '—'}</span>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" onClick={() => onOpenChange(false)}>
                  Done
                </Button>
              </div>
              {error && <p className="text-sm text-[#f07a6a]" role="status">{error}</p>}
            </>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={buildBusy || verifyBusy || broadcastBusy} onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BitcoinView() {
  const wallets = s().bitcoin.wallets
  const [setupOpen, setSetupOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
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
        <div className="flex items-end gap-2 shrink-0 self-start sm:self-auto">
          {activeId ? (
            <Button type="button" onClick={() => setSendOpen(true)}>
              <Bitcoin className="size-4" />
              Send
            </Button>
          ) : null}
          <Button type="button" onClick={() => setSetupOpen(true)} className="shrink-0 self-start sm:self-auto">
            <Plus className="size-4" />
            Add wallet
          </Button>
        </div>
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
      {activeId && (
        <SendDialog open={sendOpen} onOpenChange={setSendOpen} walletId={activeId} />
      )}
    </motion.div>
  )
}
