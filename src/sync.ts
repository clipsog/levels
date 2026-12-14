/** Sync button: asks the local Levels server to run a bank sync, then waits for new bank data. */
import { esc } from './format'
import { ago, linked, loadLinked } from './linked'
import { rerender } from './store'

type Phase = 'idle' | 'requesting' | 'waiting' | 'done' | 'timeout' | 'error'
type Settings = { mode: string | null; configured: boolean; url: string | null; key: string | null; updatedAt: string | null; cooldownMs: number; last: { ok: boolean; status: number; at: string; test: boolean } | null }

const POLL_MS = 5_000
const MAX_WAIT_MS = 180_000
const HDR = { 'x-levels': '1' }

let phase: Phase = 'idle'
let message = ''
let needsSignIn = false
let cooldownUntil = 0
let settings: Settings | null = null
let panelOpen = false
let panelMsg = ''
let panelBusy = false
let timer: number | undefined

export const syncUi = { get open() { return panelOpen } }

export type SyncSnapshot = {
  phase: Phase
  message: string
  needsSignIn: boolean
  coolingDown: boolean
  settings: Settings | null
  panelOpen: boolean
  panelMsg: string
  panelBusy: boolean
}

export function getSyncSnapshot(): SyncSnapshot {
  return {
    phase,
    message,
    needsSignIn,
    coolingDown: coolingDown(),
    settings,
    panelOpen,
    panelMsg,
    panelBusy,
  }
}

export async function toggleSyncPanel(): Promise<void> {
  panelOpen = !panelOpen
  panelMsg = ''
  if (panelOpen) await loadSyncSettings()
  rerender()
}

export function closeSyncPanel(): void {
  panelOpen = false
  rerender()
}

export async function testSyncWebhook(): Promise<void> {
  panelBusy = true
  panelMsg = 'Sending test request…'
  rerender()
  const r = await api('POST', '/api/sync-settings/test')
  if (r.data.cooldownMs) cooldownUntil = Date.now() + Number(r.data.cooldownMs)
  panelMsg =
    r.status === 200 && r.data.ok === true
      ? `Webhook answered ${String(r.data.status)} OK.`
      : String(r.data.error ?? `Failed (${r.status}).`)
  panelBusy = false
  await loadSyncSettings()
  rerender()
  scheduleCooldownRender()
}

export async function clearSyncWebhook(): Promise<void> {
  const r = await api('DELETE', '/api/sync-settings')
  panelMsg = r.status === 200 ? 'Cleared. Sync is not set up.' : `Could not clear (${r.status}).`
  await loadSyncSettings()
  rerender()
}

export async function saveSyncSettings(url: string, key: string): Promise<void> {
  panelBusy = true
  rerender()
  const r = await api('PUT', '/api/sync-settings', { url, key })
  panelBusy = false
  panelMsg = r.status === 200 ? 'Saved.' : String(r.data.error ?? `Could not save (${r.status}).`)
  if (r.status === 200) {
    settings = r.data as unknown as Settings
    if (phase === 'error') phase = 'idle'
  }
  rerender()
}

async function api(method: string, url: string, body?: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method, headers: body ? { ...HDR, 'content-type': 'application/json' } : HDR, body: body ? JSON.stringify(body) : undefined })
    let data: Record<string, unknown> = {}
    try {
      data = await res.json()
    } catch {
      /* empty */
    }
    return { status: res.status, data }
  } catch {
    return { status: 0, data: { error: 'Levels server is not reachable.' } }
  }
}

export async function loadSyncSettings(): Promise<void> {
  const r = await api('GET', '/api/sync-settings')
  if (r.status === 200) {
    settings = r.data as unknown as Settings
    if (settings.cooldownMs) cooldownUntil = Math.max(cooldownUntil, Date.now() + settings.cooldownMs)
    scheduleCooldownRender()
  }
}

const coolingDown = () => Date.now() < cooldownUntil
let cooldownTicker: number | undefined
function scheduleCooldownRender(): void {
  if (cooldownTicker || cooldownUntil <= Date.now()) return
  cooldownTicker = window.setInterval(() => {
    if (Date.now() < cooldownUntil) return
    window.clearInterval(cooldownTicker)
    cooldownTicker = undefined
    rerender()
  }, 1000)
}

export async function requestSync(headed = false): Promise<void> {
  if (phase === 'requesting' || phase === 'waiting' || coolingDown()) return
  const before = linked()?.syncedAt ?? null
  phase = 'requesting'
  message = 'Requesting sync…'
  needsSignIn = false
  rerender()
  const local = settings?.mode === 'local'
  const r = await api('POST', local ? '/api/bank-sync/run' : '/api/request-sync', local ? { headed } : undefined)
  const cd = Number(r.data.cooldownMs ?? 0)
  if (cd) cooldownUntil = Date.now() + cd
  scheduleCooldownRender()
  if (r.status !== 200 || r.data.ok !== true) {
    phase = 'error'
    message =
      r.data.code === 'not-configured'
        ? 'Sync isn\u2019t set up yet. Click ⚙ to add the webhook URL and sender key.'
        : r.data.code === 'already-running'
          ? 'A local sync is already running. Wait a minute and try again.'
          : r.data.code === 'local-not-enabled'
            ? 'Local sync is not enabled. Set LEVELS_SYNC_MODE=local and restart the server.'
            : r.data.code === 'local-mode'
              ? String(r.data.error ?? 'Not available in local mode.')
              : String(r.data.error ?? `Sync request failed (${r.status}).`)
    if (r.data.code === 'cooldown' || r.data.code === 'already-running') phase = 'idle'
    if (r.data.code === 'not-configured') panelOpen = true
    rerender()
    scheduleCooldownRender()
    return
  }
  phase = 'waiting'
  message = local ? (headed ? 'A KOHO window opened — sign in there, then the sync will finish.' : 'Syncing your connected banks in the background…') : 'Sync requested, updating…'
  rerender()
  const started = Date.now()
  window.clearInterval(timer)
  timer = window.setInterval(async () => {
    try {
      const res = await fetch('/api/linked')
      const at = res.ok ? ((await res.json()) as { linked: { syncedAt: string } | null }).linked?.syncedAt ?? null : null
      if (at && at !== before) {
        window.clearInterval(timer)
        await loadLinked()
        phase = 'done'
        message = 'Synced just now'
        rerender()
        window.setTimeout(() => {
          if (phase === 'done') {
            phase = 'idle'
            rerender()
          }
        }, 60_000)
        return
      }
    } catch {
      /* keep waiting quietly */
    }
    if (local) {
      const run = await api('GET', '/api/bank-sync/run')
      const last = (run.data.last ?? {}) as { code?: string; ok?: boolean; bank?: string }
      const queued = Array.isArray(run.data.queue) && run.data.queue.length > 0
      if (run.data.running !== true && !queued && last.code === 'NEEDS_SIGNIN') {
        window.clearInterval(timer)
        // The KOHO button stays for KOHO; other banks show "Sign in again" under Connected banks.
        needsSignIn = !last.bank || last.bank === 'koho'
        phase = 'error'
        message = needsSignIn ? 'Your KOHO session expired. Sign in again to sync.' : 'A bank session expired. Use “Sign in again” for that bank under Connected banks.'
        rerender()
        return
      }
    }
    if (Date.now() - started >= MAX_WAIT_MS) {
      window.clearInterval(timer)
      phase = 'timeout'
      message = 'Still syncing. Check back in a minute.'
      rerender()
    }
  }, POLL_MS)
}

/** Button + gear (+ status line). `where` only changes layout. */
export function syncControls(where: 'side' | 'head' | 'card' = 'head'): string {
  const busy = phase === 'requesting' || phase === 'waiting'
  const disabled = busy || coolingDown()
  const label = busy ? 'Syncing…' : 'Sync'
  const l = linked()
  const tone = phase === 'error' ? 'neg' : phase === 'done' ? 'pos' : 'muted'
  const status = phase !== 'idle' ? message : where === 'side' ? '' : l ? '' : 'Not synced yet'
  return `<div class="sync-ctl at-${where}">
    <div class="sync-btns">
      <button type="button" class="btn primary sync-btn ${busy ? 'busy' : ''}" data-act="sync-now" ${disabled ? 'disabled' : ''} title="${coolingDown() && !busy ? 'Just requested. Wait a minute before syncing again.' : settings?.mode === 'local' ? 'Run the local bank sync on this Mac' : 'Ask Grok Bot to pull fresh bank data'}"><span class="sync-ico" aria-hidden="true">↻</span>${label}</button>
      ${needsSignIn ? `<button type="button" class="btn sync-btn" data-act="sync-signin" ${disabled ? 'disabled' : ''} title="Open a KOHO window and sign in once, then the sync runs">Sign in to KOHO</button>` : ''}
      <button type="button" class="btn ghost gear" data-act="sync-settings" aria-label="Sync settings" title="Sync settings" aria-expanded="${panelOpen}">⚙</button>
    </div>
    <span class="sync-status ${tone}" role="status" aria-live="polite">${esc(status)}</span>
  </div>`
}

export function syncPanel(): string {
  if (!panelOpen) return ''
  const st = settings
  const local = st?.mode === 'local'
  return `<div class="sync-modal" role="dialog" aria-modal="true" aria-labelledby="sync-settings-title">
    <div class="sync-modal-card card">
      <header class="card-head"><h2 id="sync-settings-title">Sync settings</h2><button type="button" class="btn ghost small" data-act="sync-settings-close" aria-label="Close">✕</button></header>
      ${local
        ? `<p class="muted">Local sync is on. Pressing Sync runs the bank sync on this Mac in the background: it reads your accounts and recent transactions from your bank's website in its own headless browser (never your main Chrome profile). No window opens and no data leaves the Mac. If your bank session expired, Sync shows a "Sign in to KOHO" button instead — one click opens a window where you sign in once, then the sync runs. The webhook settings below are not used in local mode.</p>`
        : `<p class="muted">The Sync button asks your Grok Bot sync routine to pull fresh data from your read-only bank connections. Paste the routine's webhook URL and sender key from the Grok Bot routine panel. They are saved only in a private file on this Mac (<code>~/levels/.sync-webhook.json</code>), never in the browser.</p>
      <div class="sync-current">${
        st?.configured
          ? `<span>Webhook <b>${esc(st.url ?? '')}</b></span><span>Key <b>${esc(st.key ?? '')}</b></span>${st.last ? `<span>Last request: ${st.last.ok ? 'OK' : 'failed'} (${st.last.status || 'no answer'}) ${ago(st.last.at)}${st.last.test ? ' · test' : ''}</span>` : ''}`
          : '<span class="muted">Not set up yet.</span>'
      }</div>
      <form class="form-grid sync-form" data-form="sync-settings-save" autocomplete="off">
        <label class="field span-all"><span>Webhook URL</span><input name="url" type="url" inputmode="url" placeholder="${st?.configured ? 'Leave empty to keep the saved URL' : 'https://…'}" ${st?.configured ? '' : 'required'} /></label>
        <label class="field span-all"><span>Sender key</span><input name="key" type="password" autocomplete="new-password" placeholder="${st?.configured ? 'Leave empty to keep the saved key' : 'Paste the sender key'}" ${st?.configured ? '' : 'required'} /></label>
        <div class="span-all sync-form-btns">
          <button class="btn primary" type="submit" ${panelBusy ? 'disabled' : ''}>Save</button>
          <button class="btn" type="button" data-act="sync-test" ${panelBusy || !st?.configured || coolingDown() ? 'disabled' : ''} title="Sends one real request to the routine">Test</button>
          <button class="btn ghost" type="button" data-act="sync-clear" ${panelBusy || !st?.configured ? 'disabled' : ''}>Clear</button>
        </div>
      </form>
      <p class="muted small-note">Test sends one real request, so the routine may run a sync. Sync can be requested at most once a minute.</p>`}
      ${panelMsg ? `<p class="sync-msg" role="status">${panelMsg}</p>` : ''}
    </div>
  </div>`
}

export const syncHandlers = {
  click: {
    'sync-now': () => void requestSync(),
    'sync-signin': () => void requestSync(true),
    'sync-settings': async () => {
      panelOpen = !panelOpen
      panelMsg = ''
      if (panelOpen) await loadSyncSettings()
      rerender()
    },
    'sync-settings-close': () => {
      panelOpen = false
      rerender()
    },
    'sync-test': async () => {
      panelBusy = true
      panelMsg = 'Sending test request…'
      rerender()
      const r = await api('POST', '/api/sync-settings/test')
      if (r.data.cooldownMs) cooldownUntil = Date.now() + Number(r.data.cooldownMs)
      panelMsg =
        r.status === 200 && r.data.ok === true
          ? `<span class="pos">Webhook answered ${esc(String(r.data.status))} OK.</span>`
          : `<span class="neg">${esc(String(r.data.error ?? `Failed (${r.status}).`))}</span>`
      panelBusy = false
      await loadSyncSettings()
      rerender()
      scheduleCooldownRender()
    },
    'sync-clear': async () => {
      if (!confirm('Remove the saved webhook URL and sender key from this Mac?')) return
      const r = await api('DELETE', '/api/sync-settings')
      panelMsg = r.status === 200 ? 'Cleared. Sync is not set up.' : `<span class="neg">Could not clear (${r.status}).</span>`
      await loadSyncSettings()
      rerender()
    },
  },
  submit: {
    'sync-settings-save': async (_f: HTMLFormElement, d: FormData) => {
      panelBusy = true
      rerender()
      const r = await api('PUT', '/api/sync-settings', { url: String(d.get('url') ?? ''), key: String(d.get('key') ?? '') })
      panelBusy = false
      panelMsg = r.status === 200 ? '<span class="pos">Saved.</span>' : `<span class="neg">${esc(String(r.data.error ?? `Could not save (${r.status}).`))}</span>`
      if (r.status === 200) {
        settings = r.data as unknown as Settings
        if (phase === 'error') phase = 'idle'
      }
      rerender()
    },
  },
}

