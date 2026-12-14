import { esc, str } from '../format'
import { field } from '../ui'
import type { Handlers } from '../ui'
import { deleteAllData, restoreFromBackup, setVaultError, setupEncryption, unlock, vaultMessage, vaultStatus } from '../store'

const WARNING =
  '<p class="muted"><b>If you forget this passphrase, your data is gone.</b> There is no reset, no recovery, no backdoor. Write it down somewhere safe, separate from this Mac.</p>'

const LINKED_NOTE =
  '<p class="muted">Linked bank data (from the Grok Bot sync) is stored separately and is <b>not encrypted</b> — it arrives at the server as plaintext. You can delete it after unlocking, from the sidebar.</p>'

export function renderLock(): string {
  const err = vaultMessage()
  const errHtml = err ? `<p class="neg" role="alert">${esc(err)}</p>` : ''
  let body = ''
  if (vaultStatus === 'locked') {
    body = `<h1>Levels is locked</h1><p class="muted">Your data is encrypted on this Mac. Enter your passphrase to unlock it.</p>
      <form class="form-grid" data-form="vault-unlock" autocomplete="off">
        ${field('Passphrase', '<input name="passphrase" type="password" autocomplete="current-password" required autofocus />')}
        <div><button class="btn primary" type="submit">Unlock</button></div>
      </form>${errHtml}${WARNING}${LINKED_NOTE}`
  } else if (vaultStatus === 'plaintext') {
    body = `<h1>Encrypt your data</h1><p class="muted">Your data is currently stored <b>unencrypted</b>. Choose a passphrase — Levels will encrypt it in this browser and save only ciphertext to this Mac.</p>
      <form class="form-grid" data-form="vault-setup" autocomplete="off">
        ${field('New passphrase (min 8 characters)', '<input name="passphrase" type="password" autocomplete="new-password" required />')}
        ${field('Repeat passphrase', '<input name="confirm" type="password" autocomplete="new-password" required />')}
        <div><button class="btn primary" type="submit">Encrypt my data</button></div>
      </form>${errHtml}${WARNING}${LINKED_NOTE}`
  } else {
    body = `<h1>Set up Levels</h1><p class="muted">No data yet. Choose a passphrase — everything you enter will be encrypted in this browser before it is saved on this Mac.</p>
      <form class="form-grid" data-form="vault-setup" autocomplete="off">
        ${field('New passphrase (min 8 characters)', '<input name="passphrase" type="password" autocomplete="new-password" required />')}
        ${field('Repeat passphrase', '<input name="confirm" type="password" autocomplete="new-password" required />')}
        <div><button class="btn primary" type="submit">Create passphrase</button></div>
      </form>${errHtml}${WARNING}`
  }
  return `<div class="shell lock-shell"><main class="main"><div class="panel" style="max-width:32rem;margin:4rem auto;">
    <div class="brand" style="margin-bottom:1rem;"><span class="logo" aria-hidden="true"><i></i><i></i><i></i></span><b>Levels</b></div>
    ${body}
    <hr />
    <details><summary>Restore from an encrypted backup</summary>
      <form class="form-grid" data-form="vault-restore" autocomplete="off">
        ${field('Backup file', '<input name="backup" type="file" accept="application/json" required />')}
        ${field('Passphrase for that backup', '<input name="passphrase" type="password" autocomplete="current-password" required />')}
        <div><button class="btn" type="submit">Restore backup</button></div>
      </form>
    </details>
    <details><summary>Forgot your passphrase?</summary>
      <p class="muted">There is no way to recover it. The only option is to delete everything on this Mac and start empty.</p>
      <form class="form-grid" data-form="vault-reset" autocomplete="off">
        ${field('Type DELETE to confirm', '<input name="confirm" type="text" autocomplete="off" placeholder="DELETE" required />')}
        <div><button class="btn" type="submit">Delete everything and start over</button></div>
      </form>
    </details>
  </div></main></div>`
}

export const lockHandlers: Handlers = {
  submit: {
    'vault-unlock': async (_f, d) => {
      await unlock(str(d, 'passphrase'))
    },
    'vault-setup': async (_f, d) => {
      await setupEncryption(str(d, 'passphrase'), str(d, 'confirm'))
    },
    'vault-restore': async (_f, d) => {
      const file = d.get('backup') as File | null
      if (!file || file.size === 0) {
        setVaultError('Choose a backup file first.')
        return
      }
      await restoreFromBackup(await file.text(), str(d, 'passphrase'))
    },
    'vault-reset': async (_f, d) => {
      if (str(d, 'confirm') !== 'DELETE') {
        setVaultError('Type DELETE exactly to confirm.')
        return
      }
      if (!confirm('Delete all Levels data on this Mac? This cannot be undone.')) return
      const ok = await deleteAllData()
      if (!ok) setVaultError('Could not delete the data. Is the server running?')
    },
  },
}
