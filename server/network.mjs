/** Every outbound network call Levels can make, and how to turn it off. */
import { getSyncMode } from './sync-mode.mjs'
import { providerSummaries } from '../scripts/bank-sync/providers/index.mjs'
import { readEsploraSettings } from './bitcoin-settings.mjs'

export function networkCalls() {
  const fxOn = process.env.LEVELS_FX_ENABLED !== '0'
  const syncOn = process.env.LEVELS_SYNC_ENABLED !== '0'
  const storage = (process.env.LEVELS_STORAGE ?? 'file').trim().toLowerCase() === 'postgres' ? 'postgres' : 'file'
  const mode = getSyncMode()
  const esplora = readEsploraSettings()
  return [
    { id: 'fx-boc', name: 'Bank of Canada FX (USDCAD)', url: 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1', when: 'Only when the app asks for a USD-CAD rate (pending income), cached 12 h', enabled: fxOn, off: 'LEVELS_FX_ENABLED=0' },
    { id: 'fx-frankfurter', name: 'Frankfurter / ECB FX (fallback)', url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=CAD', when: 'Only if Bank of Canada fails', enabled: fxOn, off: 'LEVELS_FX_ENABLED=0' },
    { id: 'sync-webhook', name: 'Sync button webhook (Grok Bot routine)', url: 'masked - see /api/sync-settings', when: 'Only when you press Sync or Test, in webhook mode', enabled: syncOn && mode !== 'local', off: 'LEVELS_SYNC_ENABLED=0 or delete .sync-webhook.json' },
    { id: 'local-bank-sync', name: 'Local bank sync (Playwright + bank website)', url: `Only the sign-in site of each bank you connect: ${providerSummaries().filter((b) => b.loginUrl).map((b) => new URL(b.loginUrl).host).join(', ')}`, when: 'Only when you press Connect, Sync or Sign in again, or the 6-hour schedule runs, in local mode — the browser runs on this Mac and talks only to that bank, nothing is sent to any third party', enabled: mode === 'local', off: 'Set LEVELS_SYNC_MODE=webhook (or unset it) to go back to the Grok webhook' },
    { id: 'postgres', name: 'Postgres / Supabase (app_state)', url: 'DATABASE_URL or localhost:5432', when: 'Only when LEVELS_STORAGE=postgres', enabled: storage === 'postgres', off: 'unset LEVELS_STORAGE (file is the default)' },
    { id: 'shared-db', name: 'Shared finance DB (Assets bridge)', url: 'SHARED_FINANCE_DATABASE_URL', when: 'Only on PUT /api/state in Postgres mode, tagged bills only', enabled: storage === 'postgres' && !!process.env.SHARED_FINANCE_DATABASE_URL, off: 'unset SHARED_FINANCE_DATABASE_URL' },
    { id: 'render-keepalive', name: 'Render keepalive (GitHub Action)', url: 'https://YOUR-SERVICE.onrender.com/health', when: 'Every 10 min, production only - never from your Mac', enabled: false, off: 'delete .github/workflows/render-keepalive.yml' },
    ...(esplora
      ? [
          {
            id: 'bitcoin-esplora',
            name: 'Bitcoin watch-only backend (Esplora)',
            url: esplora.url,
            when: 'Only when you press Sync on a Bitcoin wallet; never before you set a backend URL',
            enabled: true,
            off: 'Clear the backend URL in Bitcoin settings',
          },
        ]
      : []),
  ]
}
