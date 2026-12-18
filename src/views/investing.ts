import { investmentsTotal, linkedInvestments, manualInvestTotal, groupOf, heldTickers, portfolio, symbols, value, WATCH, WAVE_LABEL, watchFor, type WatchName } from '../calc'
import { dateText, esc, parseAmount, pctText, signed, str, today, uid } from '../format'
import { commit, rerender, maskedMoney, s } from '../store'
import type { WatchStatus } from '../state'
import { donut, empty, field, kpi, pageHead, tone, type Handlers } from '../ui'
import { linkedOf } from '../linked'
import { renderLinkedInvestments } from './linked-ui'
import { renderInvestAccounts } from './invest-accounts'

const UI_KEY = 'levels-investing-ui'
type Ui = { tab: 'holdings' | 'watchlist' | 'earnings'; wave: string; bucket: string; status: string; q: string }
const ui: Ui = { tab: 'holdings', wave: 'all', bucket: 'all', status: 'all', q: '' }
try {
  Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'))
} catch {
  /* defaults */
}
const saveUi = () => localStorage.setItem(UI_KEY, JSON.stringify({ ...ui, q: '' }))
const openNames = new Set<string>()

const STATUSES: Array<[WatchStatus, string]> = [
  ['watching', 'Watching'],
  ['researching', 'Researching'],
  ['owned', 'Owned'],
  ['exited', 'Exited'],
  ['passed', 'Passed'],
]
const BUCKETS = ['Anchor', 'Satellite', 'Speculative']

function statusOf(n: WatchName, held: Set<string>): WatchStatus {
  return held.has(n.id) ? 'owned' : (s().investing.watch[n.id]?.status ?? 'watching')
}

export function renderInvesting(): string {
  const p = portfolio(s())
  const tabs: Array<[Ui['tab'], string]> = [
    ['holdings', 'Holdings'],
    ['watchlist', 'Watchlist'],
    ['earnings', 'Earnings log'],
  ]
  return `
    ${pageHead('Investing', 'Holdings, watchlist and earnings calls', `<div class="head-total"><span>Portfolio</span><b>${maskedMoney(investmentsTotal(s()))}</b>${p.cost ? `<span class="${tone(p.pl)}">${signed(p.pl)} (${pctText(p.plPct)})</span>` : ''}${linkedOf('investment').length || manualInvestTotal(s()) ? `<span class="muted">${[manualInvestTotal(s()) ? `${maskedMoney(manualInvestTotal(s()))} manual accounts` : '', linkedInvestments() ? `${maskedMoney(linkedInvestments())} linked` : '', p.value ? `${maskedMoney(p.value)} holdings` : ''].filter(Boolean).join(' + ')}</span>` : ''}</div>`)}
    <nav class="segmented" aria-label="Investing sections">${tabs
      .map(([id, label]) => `<button type="button" class="${ui.tab === id ? 'on' : ''}" data-act="inv-tab" data-tab="${id}">${label}</button>`)
      .join('')}</nav>
    ${ui.tab === 'watchlist' ? renderWatchlist() : ui.tab === 'earnings' ? renderEarnings() : renderHoldings()}`
}

/* ---------------- Holdings ---------------- */

function renderHoldings(): string {
  const st = s()
  const hs = st.investing.holdings
  const p = portfolio(st)
  const groups = new Map<string, number>()
  for (const h of hs) groups.set(groupOf(h), (groups.get(groupOf(h)) ?? 0) + value(h))
  const accounts = new Map<string, number>()
  for (const h of hs) accounts.set(h.account || 'No account', (accounts.get(h.account || 'No account') ?? 0) + value(h))
  return `
    <section class="card connect">
      <div>
        <b>Wealthsimple</b>
        <p class="muted">Automatic sync is coming later. For now, enter holdings by hand below. Each one is saved as a manual entry so a future sync can sit alongside it.</p>
      </div>
      <button type="button" class="btn" disabled>Connect Wealthsimple · coming later</button>
    </section>
    ${renderInvestAccounts()}
    ${renderLinkedInvestments()}
    <section class="kpis three">
      ${kpi('Market value', maskedMoney(p.value), `${hs.length} holding${hs.length === 1 ? '' : 's'}`)}
      ${kpi('Cost', maskedMoney(p.cost), 'what you paid')}
      ${kpi('Profit / loss', signed(p.pl), p.cost ? pctText(p.plPct) : '—', tone(p.pl))}
    </section>
    <section class="card">
      <header class="card-head"><h2>Holdings</h2><span class="muted">Update the price to refresh value and P/L</span></header>
      ${
        hs.length
          ? `<div class="table-wrap"><table class="table">
              <thead><tr><th>Ticker</th><th>Account</th><th class="r">Qty</th><th class="r">Cost</th><th class="r">Price</th><th class="r">Value</th><th class="r">P/L</th><th></th></tr></thead>
              <tbody>${hs
                .map((h) => {
                  const v = value(h)
                  const pl = v - h.cost
                  const w = watchFor(h.ticker)
                  return `<tr>
                    <td><b>${esc(h.ticker)}</b><span class="muted sub">${esc(h.name || w?.company || '')}${w ? ` · <span class="pill">${esc(WAVE_LABEL[w.wave] ?? w.wave)}</span>` : h.sector ? ` · ${esc(h.sector)}` : ''}</span></td>
                    <td>${esc(h.account) || '—'}</td>
                    <td class="r num">${h.qty}</td>
                    <td class="r num">${maskedMoney(h.cost)}</td>
                    <td class="r"><input class="amount" data-change="holding-price" data-id="${h.id}" inputmode="decimal" value="${h.price.toFixed(2)}" aria-label="Price of ${esc(h.ticker)}" /></td>
                    <td class="r num">${maskedMoney(v)}</td>
                    <td class="r num ${tone(pl)}">${signed(pl)}<span class="sub">${h.cost ? pctText((pl / h.cost) * 100) : ''}</span></td>
                    <td class="r"><button type="button" class="btn ghost small" data-act="holding-remove" data-id="${h.id}">Remove</button></td>
                  </tr>`
                })
                .join('')}</tbody></table></div>`
          : empty('No holdings yet. Add your first position below.')
      }
    </section>
    ${
      hs.length
        ? `<section class="grid-2">
            <article class="card"><header class="card-head"><h2>By wave / sector</h2></header>${donut([...groups.entries()].map(([label, v]) => ({ label, value: v })), maskedMoney(p.value, true), 'total')}</article>
            <article class="card"><header class="card-head"><h2>By account</h2></header>${donut([...accounts.entries()].map(([label, v]) => ({ label, value: v })), maskedMoney(p.value, true), 'total')}</article>
          </section>`
        : ''
    }
    <form class="card form-grid" data-form="holding-add">
      <h2 class="span-all">Add a holding</h2>
      ${field('Ticker', `<input name="ticker" required list="tickers" placeholder="CCJ" autocomplete="off" />`)}
      ${field('Account', '<input name="account" list="acct-kinds" placeholder="TFSA" />')}
      ${field('Quantity', '<input name="qty" inputmode="decimal" required placeholder="10" />')}
      ${field('Total cost', '<input name="cost" inputmode="decimal" required placeholder="0.00" />')}
      ${field('Current price', '<input name="price" inputmode="decimal" placeholder="Per share" />')}
      ${field('Sector (if not on watchlist)', '<input name="sector" placeholder="e.g. Banks" />')}
      <button class="btn primary" type="submit">Add holding</button>
      <datalist id="tickers">${WATCH.map((n) => `<option value="${esc(symbols(n.ticker)[0])}">${esc(n.company)}</option>`).join('')}</datalist>
      <datalist id="acct-kinds"><option>TFSA</option><option>RRSP</option><option>FHSA</option><option>Non-registered</option></datalist>
    </form>`
}

/* ---------------- Watchlist ---------------- */

function renderWatchlist(): string {
  const st = s()
  const held = heldTickers(st)
  const q = ui.q.trim().toLowerCase()
  const list = WATCH.filter(
    (n) =>
      (ui.wave === 'all' || n.wave === ui.wave) &&
      (ui.bucket === 'all' || n.bucket === ui.bucket) &&
      (ui.status === 'all' || statusOf(n, held) === ui.status) &&
      (!q || `${n.company} ${n.ticker} ${n.role}`.toLowerCase().includes(q)),
  )
  const waves = [...new Set(WATCH.map((n) => n.wave))]
  const sel = (key: string, cur: string, opts: Array<[string, string]>) =>
    `<select data-change="inv-filter" data-key="${key}" aria-label="Filter">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
  const owned = WATCH.filter((n) => statusOf(n, held) === 'owned').length
  return `
    <section class="card">
      <div class="filters">
        <input type="search" data-change="inv-search" value="${esc(ui.q)}" placeholder="Search name or ticker" aria-label="Search watchlist" />
        ${sel('wave', ui.wave, [['all', 'All waves'], ...waves.map((w): [string, string] => [w, WAVE_LABEL[w] ?? w])])}
        ${sel('bucket', ui.bucket, [['all', 'All buckets'], ...BUCKETS.map((b): [string, string] => [b, b])])}
        ${sel('status', ui.status, [['all', 'Any status'], ...STATUSES])}
      </div>
      <p class="muted count">${list.length} of ${WATCH.length} names · ${owned} owned · Anchor = core leaders, Satellite = picks & shovels, Speculative = small, high-risk bets. Not advice.</p>
      ${
        list.length
          ? `<ul class="watch">${list
              .map((n) => {
                const status = statusOf(n, held)
                const t = st.investing.watch[n.id] ?? {}
                return `<li>
                  <details data-name="${n.id}" ${openNames.has(n.id) ? 'open' : ''}>
                    <summary>
                      <div class="row-main"><b>${esc(n.company)}</b><span class="muted">${esc(n.ticker)} · ${esc(WAVE_LABEL[n.wave] ?? n.wave)}</span></div>
                      <span class="tags"><span class="pill b-${n.bucket.toLowerCase()}">${esc(n.bucket)}</span><span class="pill">${esc(n.riskLevel)} risk</span>${status !== 'watching' ? `<span class="pill s-${status}">${held.has(n.id) ? 'Owned · held' : STATUSES.find(([k]) => k === status)?.[1]}</span>` : ''}</span>
                    </summary>
                    <div class="watch-body">
                      <p class="muted">${esc(n.role)}</p>
                      <p>${esc(n.what)}</p>
                      <dl>
                        <dt>Thesis</dt><dd>${esc(n.thesis)}</dd>
                        <dt>Edge</dt><dd>${esc(n.edge)}</dd>
                        <dt class="neg">Key risk</dt><dd>${esc(n.risk)}</dd>
                        <dt>Stage · size</dt><dd>${esc(n.stage)} · ${esc(n.size)}</dd>
                        <dt>From Canada</dt><dd>${esc(n.buyable)}</dd>
                        ${n.irUrl ? `<dt>Investor relations</dt><dd><a href="${esc(n.irUrl)}" target="_blank" rel="noopener">${esc(n.irUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></dd>` : ''}
                      </dl>
                      <div class="form-grid compact">
                        ${field('Status', `<select data-change="watch-status" data-id="${n.id}">${STATUSES.map(([k, l]) => `<option value="${k}" ${status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
                        ${field('Next earnings', `<input type="date" data-change="watch-date" data-id="${n.id}" value="${esc(t.earningsDate ?? '')}" />`)}
                        ${field('Notes', `<input data-change="watch-notes" data-id="${n.id}" value="${esc(t.notes ?? '')}" placeholder="Your view, triggers…" />`, 'span-2')}
                      </div>
                    </div>
                  </details>
                </li>`
              })
              .join('')}</ul>`
          : empty('No names match these filters.')
      }
    </section>`
}

/* ---------------- Earnings ---------------- */

function renderEarnings(): string {
  const es = [...s().investing.earnings].sort((a, b) => (a.date < b.date ? 1 : -1))
  const hits = es.filter((e) => e.call === 'hit').length
  const misses = es.filter((e) => e.call === 'miss').length
  const rate = hits + misses ? Math.round((hits / (hits + misses)) * 100) : null
  return `
    <section class="kpis three">
      ${kpi('Hit rate', rate == null ? '—' : `${rate}%`, 'hits ÷ (hits + misses)', rate == null ? '' : rate >= 50 ? 'pos' : 'neg')}
      ${kpi('Calls', String(hits + misses), `${hits} hit · ${misses} miss`)}
      ${kpi('Pending', String(es.filter((e) => !e.call).length), 'waiting on results')}
    </section>
    <section class="card">
      <header class="card-head"><h2>Predictions</h2></header>
      ${
        es.length
          ? `<ul class="rows">${es
              .map(
                (e) => `<li class="row earn">
                  <div class="row-main">
                    <b>${esc(e.ticker)}${e.quarter ? ` · ${esc(e.quarter)}` : ''}</b>
                    <span class="muted">${dateText(e.date)}</span>
                    <span><span class="muted">Expected:</span> ${esc(e.expectation) || '—'}</span>
                    <span><span class="muted">Result:</span> <input class="inline-text" data-change="earn-result" data-id="${e.id}" value="${esc(e.result)}" placeholder="Fill in after the report" /></span>
                    ${e.lesson ? `<span><span class="muted">Lesson:</span> ${esc(e.lesson)}</span>` : ''}
                  </div>
                  <select data-change="earn-call" data-id="${e.id}" class="call ${e.call}" aria-label="Outcome"><option value="" ${!e.call ? 'selected' : ''}>Pending</option><option value="hit" ${e.call === 'hit' ? 'selected' : ''}>Hit</option><option value="miss" ${e.call === 'miss' ? 'selected' : ''}>Miss</option></select>
                  <button type="button" class="btn ghost small" data-act="earn-remove" data-id="${e.id}">Remove</button>
                </li>`,
              )
              .join('')}</ul>`
          : empty('No predictions yet. Write down what you expect before the next report, then grade it after.')
      }
    </section>
    <form class="card form-grid" data-form="earn-add">
      <h2 class="span-all">Log a prediction</h2>
      ${field('Ticker', '<input name="ticker" required list="tickers2" placeholder="NVDA" autocomplete="off" />')}
      ${field('Quarter', '<input name="quarter" placeholder="Q3 2026" />')}
      ${field('Report date', `<input name="date" type="date" value="${today()}" />`)}
      ${field('My expectation', '<input name="expectation" required placeholder="Beat on data-centre revenue, guide up" />', 'span-2')}
      ${field('Result', '<input name="result" placeholder="Optional for now" />')}
      ${field('Outcome', '<select name="call"><option value="">Pending</option><option value="hit">Hit</option><option value="miss">Miss</option></select>')}
      ${field('Lesson', '<input name="lesson" placeholder="Optional" />', 'span-2')}
      <button class="btn primary" type="submit">Log prediction</button>
      <datalist id="tickers2">${WATCH.map((n) => `<option value="${esc(symbols(n.ticker)[0])}">${esc(n.company)}</option>`).join('')}</datalist>
    </form>`
}

/* ---------------- handlers ---------------- */

const track = (id: string) => (s().investing.watch[id] ??= {})

export const investingHandlers: Handlers = {
  submit: {
    'holding-add': (_f, d) => {
      const ticker = str(d, 'ticker').toUpperCase()
      const qty = parseAmount(d.get('qty'))
      const cost = parseAmount(d.get('cost'))
      if (!ticker || qty == null || qty <= 0 || cost == null || cost < 0) return
      const price = parseAmount(d.get('price')) ?? Math.round((cost / qty) * 100) / 100
      s().investing.holdings.push({
        id: uid(),
        ticker,
        name: watchFor(ticker)?.company ?? '',
        account: str(d, 'account'),
        qty,
        cost,
        price,
        sector: str(d, 'sector'),
        source: 'manual',
        updatedAt: today(),
      })
      commit()
    },
    'earn-add': (_f, d) => {
      const ticker = str(d, 'ticker').toUpperCase()
      if (!ticker) return
      const call = str(d, 'call')
      s().investing.earnings.push({
        id: uid(),
        ticker,
        quarter: str(d, 'quarter'),
        date: str(d, 'date') || today(),
        expectation: str(d, 'expectation'),
        result: str(d, 'result'),
        call: call === 'hit' || call === 'miss' ? call : '',
        lesson: str(d, 'lesson'),
      })
      commit()
    },
  },
  click: {
    'inv-tab': (el) => {
      ui.tab = (el.dataset.tab as Ui['tab']) ?? 'holdings'
      saveUi()
      rerender()
    },
    'holding-remove': (el) => {
      s().investing.holdings = s().investing.holdings.filter((h) => h.id !== el.dataset.id)
      commit()
    },
    'earn-remove': (el) => {
      s().investing.earnings = s().investing.earnings.filter((e) => e.id !== el.dataset.id)
      commit()
    },
  },
  change: {
    'holding-price': (el) => {
      const h = s().investing.holdings.find((x) => x.id === el.dataset.id)
      const v = parseAmount(el.value)
      if (!h || v == null || v < 0) return
      h.price = v
      h.updatedAt = today()
      commit()
    },
    'inv-filter': (el) => {
      const key = el.dataset.key as 'wave' | 'bucket' | 'status'
      ui[key] = el.value
      saveUi()
      rerender()
    },
    'inv-search': (el) => {
      ui.q = el.value
      rerender()
    },
    'watch-status': (el) => {
      track(el.dataset.id ?? '').status = el.value as WatchStatus
      commit()
    },
    'watch-date': (el) => {
      track(el.dataset.id ?? '').earningsDate = el.value
      commit()
    },
    'watch-notes': (el) => {
      track(el.dataset.id ?? '').notes = el.value
      commit()
    },
    'earn-call': (el) => {
      const e = s().investing.earnings.find((x) => x.id === el.dataset.id)
      if (!e) return
      e.call = el.value === 'hit' || el.value === 'miss' ? el.value : ''
      commit()
    },
    'earn-result': (el) => {
      const e = s().investing.earnings.find((x) => x.id === el.dataset.id)
      if (!e) return
      e.result = el.value
      commit()
    },
  },
}

/** Keep watchlist rows open across re-renders. */
export function bindInvestingDom(root: HTMLElement): void {
  root.querySelectorAll<HTMLDetailsElement>('details[data-name]').forEach((d) =>
    d.addEventListener('toggle', () => {
      if (d.open) openNames.add(d.dataset.name ?? '')
      else openNames.delete(d.dataset.name ?? '')
    }),
  )
}
