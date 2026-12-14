import { useState, type FormEvent } from 'react'
import { RefreshCw, Settings } from 'lucide-react'
import { Button } from '@/components/obsidian/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/obsidian/dialog'
import { Input } from '@/components/obsidian/input'
import { Spinner } from '@/components/obsidian/spinner'
import { ago, linked } from '@/linked'
import {
  clearSyncWebhook,
  closeSyncPanel,
  getSyncSnapshot,
  requestSync,
  saveSyncSettings,
  testSyncWebhook,
  toggleSyncPanel,
} from '@/sync'

export function SyncControl({ compact = false }: { compact?: boolean }) {
  const snap = getSyncSnapshot()
  const busy = snap.phase === 'requesting' || snap.phase === 'waiting'
  const disabled = busy || snap.coolingDown
  const l = linked()
  const status = snap.phase !== 'idle' ? snap.message : compact ? '' : l ? '' : 'Not synced yet'

  const [url, setUrl] = useState('')
  const [senderKey, setSenderKey] = useState('')

  const statusTone =
    snap.phase === 'error'
      ? 'text-[#f07a6a]'
      : snap.phase === 'done'
        ? 'text-[#3ddc7a]'
        : 'text-muted-foreground'

  async function onSave(e: FormEvent) {
    e.preventDefault()
    await saveSyncSettings(url, senderKey)
    setUrl('')
    setSenderKey('')
  }

  return (
    <div className="flex flex-col items-start sm:items-end gap-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          type="button"
          size="default"
          disabled={disabled}
          onClick={() => void requestSync(false)}
          title={
            snap.coolingDown && !busy
              ? 'Just requested. Wait a minute before syncing again.'
              : snap.settings?.mode === 'local'
                ? 'Run the local bank sync on this Mac'
                : 'Pull fresh bank data'
          }
          className="bg-primary text-primary-foreground hover:bg-primary/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_14px_-4px_rgba(59,130,246,0.5)] active:scale-[0.98]"
        >
          {busy ? <Spinner className="size-4" /> : <RefreshCw className="size-4" />}
          <span>{busy ? 'Syncing…' : 'Sync'}</span>
        </Button>

        {snap.needsSignIn && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => void requestSync(true)}
            title="Open a KOHO window and sign in once, then the sync runs"
          >
            Sign in to KOHO
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => void toggleSyncPanel()}
          aria-label="Sync settings"
          title="Sync settings"
          aria-expanded={snap.panelOpen}
          className="rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.06]"
        >
          <Settings className="size-4" />
        </Button>
      </div>

      {status && (
        <span className={`text-xs ${statusTone}`} role="status" aria-live="polite">
          {status}
        </span>
      )}

      <Dialog
        open={snap.panelOpen}
        onOpenChange={(open) => {
          if (!open) closeSyncPanel()
        }}
      >
        <DialogContent className="bg-[#16171a] border-white/10 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_28px_64px_-12px_rgba(0,0,0,0.85)]">
          <DialogHeader>
            <DialogTitle>Sync settings</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {snap.settings?.mode === 'local'
                ? "Local sync is active. Pressing Sync runs the bank sync on this Mac in the background in its own headless browser — no window opens and no data leaves your Mac. If a bank session expires, a \"Sign in again\" button appears for that bank."
                : 'Configure your read-only bank sync webhook routine. Saved only in a private file on this Mac (~/levels/.sync-webhook.json).'}
            </DialogDescription>
          </DialogHeader>

          {snap.settings?.mode !== 'local' && (
            <div className="space-y-4">
              <div className="rounded-lg bg-white/[0.04] p-3 text-xs text-muted-foreground space-y-1 border border-white/[0.07]">
                {snap.settings?.configured ? (
                  <>
                    <div>
                      Webhook: <span className="text-foreground font-medium">{snap.settings.url}</span>
                    </div>
                    <div>
                      Key: <span className="text-foreground font-medium">{snap.settings.key}</span>
                    </div>
                    {snap.settings.last && (
                      <div>
                        Last request: {snap.settings.last.ok ? 'OK' : 'failed'} (
                        {snap.settings.last.status || 'no answer'}) {ago(snap.settings.last.at)}
                        {snap.settings.last.test ? ' · test' : ''}
                      </div>
                    )}
                  </>
                ) : (
                  <span>Not set up yet.</span>
                )}
              </div>

              <form onSubmit={(e) => void onSave(e)} className="space-y-3" autoComplete="off">
                <label className="block space-y-1.5 text-xs text-muted-foreground">
                  <span>Webhook URL</span>
                  <Input
                    type="url"
                    inputMode="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder={snap.settings?.configured ? 'Leave empty to keep saved URL' : 'https://…'}
                    required={!snap.settings?.configured}
                    className="bg-white/[0.05] border-white/10"
                  />
                </label>
                <label className="block space-y-1.5 text-xs text-muted-foreground">
                  <span>Sender key</span>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={senderKey}
                    onChange={(e) => setSenderKey(e.target.value)}
                    placeholder={snap.settings?.configured ? 'Leave empty to keep saved key' : 'Paste the sender key'}
                    required={!snap.settings?.configured}
                    className="bg-white/[0.05] border-white/10"
                  />
                </label>
                <div className="flex items-center gap-2 pt-1">
                  <Button type="submit" disabled={snap.panelBusy}>
                    Save
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={snap.panelBusy || !snap.settings?.configured || snap.coolingDown}
                    onClick={() => void testSyncWebhook()}
                  >
                    Test
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={snap.panelBusy || !snap.settings?.configured}
                    onClick={() => {
                      if (confirm('Remove the saved webhook URL and sender key from this Mac?')) {
                        void clearSyncWebhook()
                      }
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </form>
            </div>
          )}

          {snap.panelMsg && (
            <p className="text-sm text-muted-foreground" role="status">
              {snap.panelMsg}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
