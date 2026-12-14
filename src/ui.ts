import { esc } from './format'
import { ago, linked } from './linked'

export type Handlers = {
  submit?: Record<string, (form: HTMLFormElement, data: FormData) => void>
  click?: Record<string, (el: HTMLElement) => void>
  change?: Record<string, (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => void>
}

export function field(label: string, inner: string, cls = ''): string {
  return `<label class="field ${cls}"><span>${label}</span>${inner}</label>`
}

export function kpi(label: string, valueHtml: string, sub = '', tone = ''): string {
  return `<div class="kpi ${tone}"><span class="kpi-label">${label}</span><b class="kpi-value">${valueHtml}</b>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`
}

export function pageHead(title: string, sub = '', right = ''): string {
  return `<header class="page-head"><div><h1>${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>${right}</header>`
}

/** Horizontal bar; `max` sets the full width. */
export function meter(valueN: number, max: number, tone = ''): string {
  const w = max > 0 ? Math.max(0, Math.min(100, (valueN / max) * 100)) : 0
  return `<div class="meter ${tone}"><i style="width:${w.toFixed(1)}%"></i></div>`
}

export const PALETTE = ['#1f6f54', '#3b82c4', '#d08a2e', '#8a5cc2', '#c2557a', '#2a9d8f', '#7a8f3a', '#5b6b8c', '#b5654a', '#9aa39d']

export function donut(parts: Array<{ label: string; value: number }>, center: string, centerSub = ''): string {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0)
  const r = 54
  const c = 2 * Math.PI * r
  let offset = 0
  const arcs = total
    ? parts
        .filter((p) => p.value > 0)
        .map((p, i) => {
          const len = (p.value / total) * c
          const seg = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"><title>${esc(p.label)}</title></circle>`
          offset += len
          return seg
        })
        .join('')
    : `<circle r="${r}" cx="70" cy="70" fill="none" stroke="var(--line)" stroke-width="18" />`
  const legend = parts
    .filter((p) => p.value > 0)
    .map(
      (p, i) =>
        `<li><i style="background:${PALETTE[i % PALETTE.length]}"></i><span>${esc(p.label)}</span><b>${total ? Math.round((p.value / total) * 100) : 0}%</b></li>`,
    )
    .join('')
  return `<div class="donut-wrap"><svg class="donut" viewBox="0 0 140 140" role="img" aria-label="Allocation chart">${arcs}<text x="70" y="68" text-anchor="middle" class="donut-center">${esc(center)}</text><text x="70" y="86" text-anchor="middle" class="donut-sub">${esc(centerSub)}</text></svg><ul class="legend">${legend}</ul></div>`
}

export function empty(text: string): string {
  return `<p class="empty">${text}</p>`
}

export function tone(n: number): string {
  return n > 0 ? 'pos' : n < 0 ? 'neg' : ''
}

/** "Bank data synced X ago" badge with the how-to-refresh note. */
export function syncBadge(): string {
  const l = linked()
  if (!l) return `<span class="sync-badge off" title="No bank data imported yet">Bank data not synced</span>`
  const stale = Date.now() - Date.parse(l.syncedAt) > 2 * 86_400_000
  return `<details class="sync-badge ${stale ? 'stale' : ''}"><summary>Bank data synced ${ago(l.syncedAt)}</summary>
    <div class="sync-pop">
      <b>Last synced ${new Date(l.syncedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</b>
      <p>Balances and transactions come from your read-only ${l.institutions.map((i) => esc(i.name.replace(/\s*-\s*Personal$/i, ''))).join(' and ')} connections. Levels never signs in to your bank and can't move money.</p>
      <p><b>How to refresh:</b> press Sync above (or let the schedule do it). It pulls fresh data from your read-only bank connections, then imports into this app on your Mac.</p>
    </div></details>`
}
