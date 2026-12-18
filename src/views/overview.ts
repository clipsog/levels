import { budgetMonth, monthKey, cash, cardsOwing, costs, countedManualAccounts, debtTotal, groupOf, income, investmentsTotal, liabilities, netWorth, netWorthCore, portfolio, value } from '../calc'
import { linked, linkedOf } from '../linked'
import { esc, monthText, pctText, signed } from '../format'
import { s, maskedMoney } from '../store'
import { donut, empty, kpi, meter, pageHead, syncBadge, tone, type Handlers } from '../ui'
import { syncControls } from '../sync'
import { conversionText, renderPending } from './pending'
import { countedInvestAccounts } from '../calc'
import { pendingCadTotal, pendingRows, pendingWaiting } from '../pending'

const NOTE_KEY = 'levels-migration-note-dismissed'

export function renderOverview(): string {
  const st = s()
  const nw = netWorth(st)
  const c = cash(st)
  const inc = income(st)
  const out = costs(st)
  const net = inc - out
  const p = portfolio(st)
  const liab = liabilities(st)
  const inv = investmentsTotal(st)
  const nLinked = linkedOf('cash').length
  const nManual = countedManualAccounts(st).length
  const b = budgetMonth(st)

  const costGroups = new Map<string, number>()
  for (const l of st.cashflow.filter((x) => x.counted && x.type === 'cost')) costGroups.set(l.category || 'Other', (costGroups.get(l.category || 'Other') ?? 0) + l.amount)
  const costRows = [...costGroups.entries()].sort((a, b2) => b2[1] - a[1])
  const maxFlow = Math.max(inc, out, 1)

  const pend = pendingCadTotal(st)
  const pRows = pendingRows(st)
  const pendNames = [...new Set(pRows.map((r) => r.item.name))].join(' + ') || 'pending'
  const nwParts: Array<{ label: string; value: number; cls: string; detail?: string }> = [
    { label: 'Cash', value: c, cls: 'asset' },
    { label: 'Investments', value: inv, cls: 'asset2' },
    ...pRows.map((r) => ({ label: `${esc(r.item.name)} (pending)`, value: r.cad ?? 0, cls: 'asset3', detail: conversionText(r.item) })),
    { label: 'Debts', value: liab, cls: 'liab' },
  ]
  const nwMax = Math.max(c + inv + pend, liab, 1)

  const groups = new Map<string, number>()
  for (const h of st.investing.holdings) groups.set(groupOf(h), (groups.get(groupOf(h)) ?? 0) + value(h))

  const note =
    st.migratedFrom && localStorage.getItem(NOTE_KEY) !== '1'
      ? `<section class="card notice">
          <div><b>Your data was moved from the old Levels.</b> Accounts, income and costs, budget spending, debts and your credit card and score were carried over. Your savings goal and the old Engine plan were left out; they are kept in the backup.
          ${st.migratedFrom.notes.length ? `<details><summary>Migration details</summary><ul>${st.migratedFrom.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}</div>
          <button type="button" class="btn ghost" data-act="dismiss-note">Dismiss</button>
        </section>`
      : ''

  return `
    ${pageHead('Overview', linked() ? 'Where your money is today, from your bank connections and your own entries' : 'Where your money is today', `<div class="head-sync">${syncBadge()}${syncControls('head')}</div>`)}
    ${note}
    <section class="hero card">
      <div>
        <span class="kpi-label">${pRows.length ? `Net worth incl. ${esc(pendNames.toLowerCase())}` : 'Net worth'}</span>
        <b class="hero-value">${maskedMoney(nw)}</b>
        ${pRows.length ? `<span class="nw-without">Without ${esc(pendNames.toLowerCase())}: <b>${maskedMoney(netWorthCore(st))}</b></span>` : ''}
        <span class="kpi-sub">Cash ${maskedMoney(c)} + investments ${maskedMoney(inv)}${pRows.length ? ` + ${esc(pendNames.toLowerCase())} (pending) ${maskedMoney(pend)}` : ''} − debts ${maskedMoney(liab)}${pendingWaiting(st).length ? ' · <span class="neg">pending amount waiting for exchange rate</span>' : ''}</span>
      </div>
      <div class="nw-bars">
        ${nwParts
          .map(
            (x) => `<div class="nw-row ${x.detail ? 'has-detail' : ''}"><span>${x.label}</span><div class="meter ${x.cls}"><i style="width:${((x.value / nwMax) * 100).toFixed(1)}%"></i></div><b>${maskedMoney(x.value, true)}</b>${x.detail ? `<small class="nw-detail">${x.detail}</small>` : ''}</div>`,
          )
          .join('')}
      </div>
    </section>
    <section class="kpis">
      ${kpi('Cash', maskedMoney(c), linked() ? `${nLinked} linked${nManual ? ` + ${nManual} manual` : ''} account${nLinked + nManual === 1 ? '' : 's'}` : `${st.accounts.length} account${st.accounts.length === 1 ? '' : 's'}`)}
      ${kpi('Monthly net cash flow', signed(net), `${maskedMoney(inc, true)} in · ${maskedMoney(out, true)} out`, tone(net))}
      ${kpi('Investments', maskedMoney(inv), [
        ...countedInvestAccounts(st).map((a) => `${esc(a.name)} ${maskedMoney(a.balance, true)} (manual)`),
        linkedOf('investment').length ? `${linkedOf('investment').length} linked ${maskedMoney(linkedOf('investment').reduce((x, a) => x + a.balance, 0), true)}` : '',
        p.value ? `holdings ${maskedMoney(p.value, true)}${p.cost ? ` <span class="${tone(p.pl)}">${signed(p.pl)} (${pctText(p.plPct)})</span>` : ''}` : '',
      ].filter(Boolean).join(' · ') || 'No investments yet')}
      ${kpi('Debt', maskedMoney(liab), `${maskedMoney(debtTotal(st), true)} debts${cardsOwing(st) ? ` + ${maskedMoney(cardsOwing(st))} on cards` : ''}`, liab ? 'neg-soft' : '')}
    </section>
    ${renderPending('quick')}
    <section class="grid-2">
      <article class="card">
        <header class="card-head"><h2>Monthly cash flow</h2><button type="button" class="btn link" data-go="cashflow">Edit</button></header>
        <div class="flow-bars">
          <div class="nw-row"><span>Income</span>${meter(inc, maxFlow, 'pos')}<b>${maskedMoney(inc, true)}</b></div>
          <div class="nw-row"><span>Costs</span>${meter(out, maxFlow, 'neg')}<b>${maskedMoney(out, true)}</b></div>
          <div class="nw-row total"><span>Left over</span><span></span><b class="${tone(net)}">${signed(net)}</b></div>
        </div>
        <h3>Costs by category</h3>
        ${
          costRows.length
            ? `<div class="flow-bars">${costRows.map(([name, v]) => `<div class="nw-row"><span>${esc(name)}</span>${meter(v, costRows[0][1])}<b>${maskedMoney(v, true)}</b></div>`).join('')}</div>`
            : empty('No monthly costs yet.')
        }
      </article>
      <article class="card">
        <header class="card-head"><h2>Budget · ${monthText(monthKey())}</h2><button type="button" class="btn link" data-go="budget">Open</button></header>
        ${
          b.rows.length
            ? `<p class="big-line">${maskedMoney(b.spent)} <span class="muted">of ${maskedMoney(b.planned)} spent${linked() ? ` · ${maskedMoney(b.bankSpent, true)} from bank` : ''}</span></p>${meter(b.spent, b.planned, b.spent > b.planned ? 'neg' : '')}
               <div class="flow-bars">${b.rows
                 .slice(0, 5)
                 .map((r) => `<div class="nw-row"><span>${esc(r.name)}</span>${meter(r.spent, r.monthly, r.spent > r.monthly ? 'neg' : '')}<b>${maskedMoney(r.spent, true)} / ${maskedMoney(r.monthly, true)}</b></div>`)
                 .join('')}</div>`
            : `<p class="big-line">${maskedMoney(b.spent)} <span class="muted">spent this month</span></p>${empty('No budget categories yet. Add a few in Budget to see spent vs planned.')}`
        }
        <h3>Investments</h3>
        ${
          st.investing.holdings.length
            ? donut(
                [...groups.entries()].map(([label, v]) => ({ label, value: v })),
                maskedMoney(p.value, true),
                'portfolio',
              )
            : `${
                st.investing.accounts.length
                  ? `<ul class="rows inv-quick">${st.investing.accounts
                      .map(
                        (a) => `<li class="row wrap-row"><div class="row-main"><b>${esc(a.name)}</b><span class="muted">${countedInvestAccounts(st).includes(a) ? `manual - until ${esc(a.institution || 'it')} is linked` : 'replaced by linked account'} · as of ${a.asOf}</span></div>
                        <form class="inline" data-form="invacct-balance" data-id="${a.id}"><span class="ccy">CAD</span><input name="balance" inputmode="decimal" value="${a.balance.toFixed(2)}" aria-label="Balance for ${esc(a.name)}" /><button class="btn primary small" type="submit">Update</button></form></li>`,
                      )
                      .join('')}${linkedOf('investment')
                      .map((x) => `<li class="row"><div class="row-main"><b>${esc(x.name)}</b><span class="muted">linked · read-only</span></div><b class="num">${maskedMoney(x.balance)}</b></li>`)
                      .join('')}</ul>`
                  : empty(inv > 0 ? `No manual holdings yet. Linked: ${linkedOf('investment').map((x) => `${esc(x.name)} ${maskedMoney(x.balance)}`).join(', ')}.` : 'No holdings yet.')
              }<button type="button" class="btn" data-go="investing">Open Investing</button>`
        }
      </article>
    </section>`
}

export const overviewHandlers: Handlers = {
  click: {
    'dismiss-note': () => {
      localStorage.setItem(NOTE_KEY, '1')
      document.querySelector('.notice')?.remove()
    },
  },
}
