import { esc, parseAmount, round, str, uid } from '../format'
import { fxInfo, loadFx, pendingCadTotal, pendingWaiting, toCad, usdCadRate } from '../pending'
import type { Currency, PendingItem } from '../state'
import { commit, maskedMoney, rerender, s } from '../store'
import { empty, field, type Handlers } from '../ui'

export const cur = (n: number, c: Currency) => (c === 'USD' ? `US${maskedMoney(n)}` : `C${maskedMoney(n)}`)

function sparkline(item: PendingItem): string {
  const pts = item.updates.slice(-30)
  if (pts.length < 2) return ''
  const w = 120
  const h = 28
  const vals = pts.map((p) => p.amount)
  const min = Math.min(...vals)
  const span = Math.max(...vals) - min || 1
  const xy = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 2 - ((p.amount - min) / span) * (h - 4)).toFixed(1)}`).join(' ')
  const first = vals[0]
  const last = vals[vals.length - 1]
  return `<span class="spark" title="${pts.length} updates · ${cur(first, item.currency)} → ${cur(last, item.currency)}"><svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${xy}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg><span class="${last >= first ? 'pos' : 'neg'}">${last >= first ? '+' : '−'}${cur(Math.abs(last - first), item.currency)}</span></span>`
}

/** "US$1,109.81 = C$1,583.81 @ 1.4271" */
export function conversionText(item: PendingItem): string {
  if (item.currency === 'CAD') return cur(item.amount, 'CAD')
  const { rate } = usdCadRate(s())
  const cad = toCad(s(), item)
  return cad != null && rate ? `${cur(item.amount, 'USD')} = ${cur(cad, 'CAD')} @ ${rate.toFixed(4)}` : `${cur(item.amount, 'USD')} = waiting for exchange rate`
}

function itemBlock(item: PendingItem): string {
  const cad = toCad(s(), item)
  const last = item.updates[item.updates.length - 1]
  return `<div class="pend-item">
    <div class="pend-top">
      <div class="row-main"><b>${esc(item.name)} <span class="pill">pending</span></b><span class="muted">${last ? `Updated ${new Date(last.at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not entered yet'} · counts in net worth</span></div>
      <div class="amount-col"><b class="num">${cur(item.amount, item.currency)}</b>${item.currency === 'USD' ? `<span class="${cad == null && item.amount ? 'neg' : 'muted'}">${cad != null ? `= ${cur(cad, 'CAD')}` : 'waiting for rate'}</span>` : ''}</div>
    </div>
    <form class="pend-update" data-form="pending-update" data-id="${item.id}">
      <label class="sr-only" for="pu-${item.id}">${esc(item.name)} earned so far (${item.currency})</label>
      <span class="ccy">${item.currency}</span><input id="pu-${item.id}" name="amount" inputmode="decimal" placeholder="${item.amount ? item.amount.toFixed(2) : 'Earned so far'}" required />
      <button class="btn primary small" type="submit">Update</button>
      ${sparkline(item)}
    </form>
  </div>`
}

export function rateLine(): string {
  const st = s()
  const { rate, label } = usdCadRate(st)
  const { fxError } = fxInfo()
  if (rate) return `<p class="muted small-note">USD→CAD ${rate.toFixed(4)} (${esc(label)})</p>`
  return `<p class="small-note neg">${esc(fxError || 'Getting the exchange rate…')} ${fxError ? 'Retrying automatically; or set a manual rate under Cash flow → Pending income.' : ''}</p>`
}

export function renderPending(mode: 'quick' | 'full'): string {
  const st = s()
  const items = st.pending.items
  const total = pendingCadTotal(st)
  const waiting = pendingWaiting(st).length
  if (mode === 'quick') {
    if (!items.length) return ''
    return `<article class="card pending">
      <header class="card-head"><div><h2>Pending income</h2><p class="muted">Earned, not paid out yet · ${maskedMoney(total)} CAD in net worth${waiting ? ' (waiting for rate)' : ''}</p></div><button type="button" class="btn link" data-go="cashflow">Manage</button></header>
      ${items.map(itemBlock).join('')}
      ${rateLine()}
    </article>`
  }
  return `<section class="card pending" id="pending">
    <header class="card-head"><div><h2>Pending income</h2><p class="muted">Money you've earned but haven't been paid yet. It counts in net worth (in CAD). When it lands in your bank, update the amount (e.g. to what's still owed).</p></div><b>${maskedMoney(total)}<span class="muted"> CAD</span></b></header>
    ${
      items.length
        ? items
            .map((it) => {
              const line = it.lineId ? st.cashflow.find((l) => l.id === it.lineId) : null
              return `<div class="pend-full">
                ${itemBlock(it)}
                <div class="pend-settings">
                  <label class="field"><span>Currency</span><select data-change="pending-ccy" data-id="${it.id}"><option ${it.currency === 'USD' ? 'selected' : ''}>USD</option><option ${it.currency === 'CAD' ? 'selected' : ''}>CAD</option></select></label>
                  <div class="pend-actions"><button type="button" class="btn ghost small" data-act="pending-remove" data-id="${it.id}">Remove</button></div>
                </div>
                ${
                  line
                    ? `<label class="toggle line-toggle"><input type="checkbox" data-change="pending-countline" data-id="${it.id}" ${it.countLine ? 'checked' : ''} /><span>Also count your "${esc(line.name)}" line (${maskedMoney(line.amount)}/mo) in monthly cash flow. Off by default so the same money isn't counted twice.</span></label>`
                    : ''
                }
                ${it.updates.length ? `<details class="pend-hist"><summary>${it.updates.length} update${it.updates.length === 1 ? '' : 's'}</summary><ul>${[...it.updates].reverse().slice(0, 30).map((u) => `<li><span>${new Date(u.at).toLocaleDateString('en-CA', { dateStyle: 'medium' })}</span><b class="num">${cur(u.amount, it.currency)}</b></li>`).join('')}</ul></details>` : ''}
              </div>`
            })
            .join('')
        : empty('Nothing pending.')
    }
    <form class="form-grid compact" data-form="pending-add">
      ${field('Name', '<input name="name" required placeholder="Sponsorship" />')}
      ${field('Amount', '<input name="amount" inputmode="decimal" required placeholder="0.00" />')}
      ${field('Currency', '<select name="currency"><option>USD</option><option>CAD</option></select>')}
      <button class="btn" type="submit">Add pending item</button>
    </form>
    <div class="fx-row">
      ${rateLine()}
      <form class="inline" data-form="fx-override">
        <label class="sr-only" for="fx-ov">Manual USD→CAD rate</label>
        <input id="fx-ov" name="rate" inputmode="decimal" placeholder="Manual rate" value="${st.pending.fxOverride ?? ''}" />
        <button class="btn small" type="submit">${st.pending.fxOverride ? 'Update' : 'Use'}</button>
        ${st.pending.fxOverride ? '<button class="btn ghost small" type="button" data-act="fx-clear">Use live rate</button>' : '<button class="btn ghost small" type="button" data-act="fx-refresh">Refresh rate</button>'}
      </form>
    </div>
  </section>`
}

const item = (id?: string) => s().pending.items.find((i) => i.id === id)

export const pendingHandlers: Handlers = {
  submit: {
    'pending-update': (f, d) => {
      const it = item(f.dataset.id)
      const n = parseAmount(d.get('amount'))
      if (!it || n == null || n < 0) return
      it.amount = round(n)
      const at = new Date().toISOString()
      const last = it.updates[it.updates.length - 1]
      // One point per day in the history: a second update the same day replaces it.
      if (last && new Date(last.at).toDateString() === new Date().toDateString()) Object.assign(last, { at, amount: it.amount })
      else it.updates.push({ at, amount: it.amount })
      commit()
    },
    'pending-add': (_f, d) => {
      const name = str(d, 'name')
      const n = parseAmount(d.get('amount'))
      if (!name || n == null || n < 0) return
      const currency = (str(d, 'currency') === 'CAD' ? 'CAD' : 'USD') as Currency
      s().pending.items.push({ id: uid(), name, currency, amount: round(n), updates: [{ at: new Date().toISOString(), amount: round(n) }], lineId: null, countLine: false })
      commit()
    },
    'fx-override': (_f, d) => {
      const n = parseAmount(d.get('rate'))
      if (n == null || n < 0.5 || n > 3) return
      s().pending.fxOverride = n
      commit()
    },
  },
  change: {
    'pending-ccy': (el) => {
      const it = item(el.dataset.id)
      if (!it) return
      it.currency = el.value === 'CAD' ? 'CAD' : 'USD'
      commit()
    },
    'pending-countline': (el) => {
      const it = item(el.dataset.id)
      if (!it) return
      it.countLine = (el as HTMLInputElement).checked
      commit()
    },
  },
  click: {
    'pending-remove': (el) => {
      const it = item(el.dataset.id)
      if (!it || !confirm(`Remove pending item "${it.name}" and its update history?`)) return
      s().pending.items = s().pending.items.filter((x) => x.id !== it.id)
      commit()
    },
    'fx-clear': () => {
      s().pending.fxOverride = null
      commit()
    },
    'fx-refresh': async () => {
      await loadFx(true)
      rerender()
    },
  },
}
