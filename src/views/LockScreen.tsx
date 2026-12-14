import { useState, type FormEvent } from 'react'
import { AlertCircle, Eye, EyeOff, Lock } from 'lucide-react'
import { motion } from 'motion/react'
import { BrandMark } from '@/components/BrandMark'
import { Badge } from '@/components/obsidian/badge'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Input } from '@/components/obsidian/input'
import { LiquidMetal } from '@/components/obsidian/liquid-metal'
import {
  deleteAllData,
  restoreFromBackup,
  setVaultError,
  setupEncryption,
  unlock,
  vaultMessage,
  vaultStatus,
} from '@/store'

export function LockScreen() {
  const [passphrase, setPassphrase] = useState('')
  const [confirmPass, setConfirmPass] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [busy, setBusy] = useState(false)

  const [restoreFile, setRestoreFile] = useState<File | null>(null)
  const [restorePass, setRestorePass] = useState('')
  const [resetText, setResetText] = useState('')

  const err = vaultMessage()

  async function onUnlock(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    await unlock(passphrase)
    setBusy(false)
  }

  async function onSetup(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    await setupEncryption(passphrase, confirmPass)
    setBusy(false)
  }

  async function onRestore(e: FormEvent) {
    e.preventDefault()
    if (!restoreFile || restoreFile.size === 0) {
      setVaultError('Choose a backup file first.')
      return
    }
    setBusy(true)
    await restoreFromBackup(await restoreFile.text(), restorePass)
    setBusy(false)
  }

  async function onReset(e: FormEvent) {
    e.preventDefault()
    if (resetText.trim() !== 'DELETE') {
      setVaultError('Type DELETE exactly to confirm.')
      return
    }
    if (!confirm('Delete all Levels data on this Mac? This cannot be undone.')) return
    setBusy(true)
    const ok = await deleteAllData()
    setBusy(false)
    if (!ok) setVaultError('Could not delete the data. Is the server running?')
  }

  const title =
    vaultStatus === 'locked'
      ? 'Levels is locked'
      : vaultStatus === 'plaintext'
        ? 'Encrypt your data'
        : 'Set up Levels'

  const subtitle =
    vaultStatus === 'locked'
      ? 'Your personal ledger is encrypted on this Mac. Enter your passphrase to unlock it.'
      : vaultStatus === 'plaintext'
        ? 'Your data is currently stored unencrypted. Choose a passphrase — Levels will encrypt it in this browser before saving to this Mac.'
        : 'No data yet. Choose a passphrase — everything you enter will be encrypted in this browser before it is saved on this Mac.'

  return (
    <motion.div
      key="lock-screen"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      className="relative min-h-screen flex items-center justify-center p-4 sm:p-8 bg-[#0b0b0c] overflow-hidden"
    >
      {/* Tasteful, calm ObsidianUI LiquidMetal ambient background */}
      <div className="pointer-events-none fixed inset-0 z-0 opacity-30">
        <LiquidMetal
          colorBack="#0b0b0c"
          colorTint="#333c4d"
          speed={0.16}
          repetition={3}
          distortion={0.08}
          scale={1.4}
        />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_75%_65%_at_50%_42%,rgba(11,11,12,0.35)_0%,#0b0b0c_85%)]"
      />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 ob-grid-bg" />

      <motion.main
        initial={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-[460px]"
      >
        <Card className="bg-[#141416]/90 backdrop-blur-xl border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_32px_80px_-20px_rgba(0,0,0,0.85)] rounded-2xl py-6 gap-5">
          <CardHeader className="px-6 gap-3">
            <div className="flex items-center justify-between gap-3">
              <BrandMark />
              <Badge className="bg-[#2ecc71]/12 text-[#3ddc7a] border-[#3ddc7a]/25 gap-1.5 font-medium">
                <Lock className="size-3" />
                AES-GCM
              </Badge>
            </div>
            <div className="pt-1 space-y-1.5">
              <CardTitle className="text-2xl font-semibold tracking-[-0.025em] text-foreground" tabIndex={-1}>
                {title}
              </CardTitle>
              <CardDescription className="text-sm text-muted-foreground leading-relaxed">
                {subtitle}
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="px-6 space-y-4">
            {vaultStatus === 'locked' ? (
              <form onSubmit={(e) => void onUnlock(e)} className="space-y-3.5" autoComplete="off">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/70">Passphrase</span>
                  <div className="relative flex items-center">
                    <Input
                      name="passphrase"
                      type={showPass ? 'text' : 'password'}
                      autoComplete="current-password"
                      autoFocus
                      required
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      className="pr-10 h-10 bg-white/[0.05] border-white/12 text-foreground focus-visible:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                      aria-pressed={showPass}
                      className="absolute right-1.5 grid place-items-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-white/[0.08] transition-colors"
                    >
                      {showPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </label>

                <Button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 bg-primary text-primary-foreground hover:bg-primary/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_16px_-4px_rgba(59,130,246,0.5)] active:scale-[0.99]"
                >
                  {busy ? 'Unlocking…' : 'Unlock'}
                </Button>
              </form>
            ) : (
              <form onSubmit={(e) => void onSetup(e)} className="space-y-3.5" autoComplete="off">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/70">New passphrase (min 8 characters)</span>
                  <Input
                    name="passphrase"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="h-10 bg-white/[0.05] border-white/12 text-foreground"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-white/70">Repeat passphrase</span>
                  <Input
                    name="confirm"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                    className="h-10 bg-white/[0.05] border-white/12 text-foreground"
                  />
                </label>
                <Button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 bg-primary text-primary-foreground hover:bg-primary/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                >
                  {vaultStatus === 'plaintext' ? 'Encrypt my data' : 'Create passphrase'}
                </Button>
              </form>
            )}

            {err && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg bg-[#f04b4b]/12 border border-[#f07a6a]/25 px-3 py-2 text-xs text-[#fca5a5]"
              >
                <AlertCircle className="size-4 shrink-0 text-[#f07a6a]" />
                <span>{err}</span>
              </div>
            )}

            <div className="space-y-2 text-xs leading-relaxed text-muted-foreground pt-1">
              <p>
                <strong className="text-white/75 font-medium">If you forget this passphrase, your data is gone.</strong>{' '}
                There is no reset, no recovery, no backdoor. Write it down somewhere safe, separate from this Mac.
              </p>
              {vaultStatus !== 'setup' && (
                <p>
                  Linked bank data (from the local bank sync) is stored separately and is{' '}
                  <strong className="text-white/75 font-medium">not encrypted</strong> — it arrives at the server as
                  plaintext.
                </p>
              )}
            </div>

            <div className="h-px bg-white/[0.08]" />

            <div className="space-y-2">
              <details className="group rounded-xl bg-white/[0.025] border border-white/[0.06] px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-white/75 group-open:text-foreground select-none">
                  Restore from an encrypted backup
                </summary>
                <form onSubmit={(e) => void onRestore(e)} className="mt-3 space-y-2.5" autoComplete="off">
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Backup file</span>
                    <Input
                      type="file"
                      accept="application/json"
                      required
                      onChange={(e) => setRestoreFile(e.target.files?.[0] ?? null)}
                      className="bg-white/[0.04] border-white/10 text-xs file:text-foreground"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Passphrase for that backup</span>
                    <Input
                      type="password"
                      autoComplete="current-password"
                      required
                      value={restorePass}
                      onChange={(e) => setRestorePass(e.target.value)}
                      className="bg-white/[0.04] border-white/10"
                    />
                  </label>
                  <Button type="submit" variant="secondary" size="sm" disabled={busy}>
                    Restore backup
                  </Button>
                </form>
              </details>

              <details className="group rounded-xl bg-white/[0.025] border border-white/[0.06] px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-white/75 group-open:text-foreground select-none">
                  Forgot your passphrase?
                </summary>
                <p className="mt-2 text-muted-foreground leading-relaxed">
                  There is no way to recover it. The only option is to delete everything on this Mac and start empty.
                </p>
                <form onSubmit={(e) => void onReset(e)} className="mt-2.5 space-y-2.5" autoComplete="off">
                  <label className="block space-y-1">
                    <span className="text-muted-foreground">Type DELETE to confirm</span>
                    <Input
                      type="text"
                      placeholder="DELETE"
                      required
                      value={resetText}
                      onChange={(e) => setResetText(e.target.value)}
                      className="bg-white/[0.04] border-white/10"
                    />
                  </label>
                  <Button type="submit" variant="destructive" size="sm" disabled={busy}>
                    Delete everything and start over
                  </Button>
                </form>
              </details>
            </div>
          </CardContent>
        </Card>
      </motion.main>
    </motion.div>
  )
}
