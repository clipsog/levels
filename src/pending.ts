/** Pending income (Clipping first): earned but not paid out yet. Counts in net worth, converted to CAD. */
import { round } from './format'
import type { FlowLine, State } from './state'

export type Fx = { rate: number; date: string; source: string; fetchedAt: string; stale: boolean }
let fx: Fx | null = null
let fxError = ''
let fxLoading = false
let retryTimer: number | undefined
let onFx: () => void = () => {}
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000]
let attempt = 0

/** Fetch the USD→CAD rate. Retries on failure (e.g. the API restarting) and re-renders when it lands. */
export async function loadFx(refresh = false): Promise<void> {
  window.clearTimeout(retryTimer)
  fxLoading = true
  try {
    const res = await fetch(`/api/fx/usdcad${refresh ? '?refresh=1' : ''}`)
    const j = res.ok ? await res.json() : { ok: false, error: `Levels server answered ${res.status}.` }
    if (j.ok) {
      fx = j
      fxError = ''
      attempt = 0
    } else fxError = j.error ?? 'No rate available.'
  } catch {
    fxError = 'Could not reach the Levels server for a rate.'
  }
  fxLoading = false
  if (!fx) retryTimer = window.setTimeout(() => void loadFx(refresh).then(onFx), RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)])
}
export function onFxChange(fn: () => void): void {
  onFx = fn
  // Refresh a rate older than 12 h when the tab comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!fx || Date.now() - Date.parse(fx.fetchedAt) > 12 * 3_600_000)) void loadFx().then(onFx)
  })
}
export const fxInfo = () => ({ fx, fxError, fxLoading })

/** The rate in use: your override, else the fetched one. */
export function usdCadRate(s: State): { rate: number | null; label: string } {
  if (s.pending.fxOverride) return { rate: s.pending.fxOverride, label: 'your manual rate' }
  if (fx) return { rate: fx.rate, label: `${fx.source}, ${fx.date}${fx.stale ? ', cached' : ''}` }
  return { rate: null, label: '' }
}

export function toCad(s: State, item: { currency: string; amount: number }): number | null {
  if (item.currency === 'CAD') return round(item.amount)
  const { rate } = usdCadRate(s)
  return rate ? round(item.amount * rate) : null
}

/** True when a cash-flow line counts in monthly totals (a line replaced by a pending item does not, unless you say so). */
export function lineCounts(s: State, l: FlowLine): boolean {
  if (!l.counted) return false
  const it = s.pending?.items.find((i) => i.lineId === l.id)
  return !it || it.countLine
}
export const replacedBy = (s: State, l: FlowLine) => s.pending?.items.find((i) => i.lineId === l.id && !i.countLine) ?? null

export function pendingRows(s: State) {
  return (s.pending?.items ?? []).filter((i) => i.amount > 0).map((i) => ({ item: i, cad: toCad(s, i) }))
}
/** Pending total in CAD (items still waiting for a rate are left out, see pendingWaiting). */
export function pendingCadTotal(s: State): number {
  return round(pendingRows(s).reduce((a, r) => a + (r.cad ?? 0), 0))
}
export const pendingWaiting = (s: State) => pendingRows(s).filter((r) => r.cad == null)
