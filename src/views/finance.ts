import { budgetMonth, cash, costs, countedManualAccounts, income, liabilities, monthKey, sum } from '../calc'
import { linked, linkedOf } from '../linked'
import { syncControls } from '../sync'
import { lineCounts, replacedBy } from '../pending'
import { renderPending } from './pending'
import { bankAverage, manualAccountDup, renderBankTransactions, renderLinkedAccounts, renderLinkedLiabilities, renderRecurring } from './linked-ui'
import { dateText, esc, monthText, parseAmount, signed, str, today, uid } from '../format'
import { commit, rerender, maskedMoney, s } from '../store'
import type { AccountKind, FlowLine } from '../state'
import { empty, field, kpi, meter, pageHead, tone, type Handlers } from '../ui'

const KINDS: Array<[AccountKind, string]> = [
  ['chequing', 'Chequing'],
  ['savings', 'Savings'],
  ['other', 'Other'],
]

/* ---------------- Accounts ---------------- */

export function renderAccounts(): string {
  const st = s()
  return `
    ${pageHead('Accounts', 'Bank balances. Investments go under Investing.', `<div class="head-total"><span>Cash total</span><b>${maskedMoney(cash(st))}</b><span class="muted">${linkedOf('cash').length} linked + ${countedManualAccounts(st).length} manual</span>${syncControls('head')}</div>`)}
    ${renderLinkedAccounts()}
    <section class="card">
      <header class="card-head"><div><h2>Manual accounts</h2><p class="muted">${linked() ? 'Entered by you. If one is the same account as a linked one, Levels uses the bank balance instead.' : 'Entered by you.'}</p></div></header>
      ${
        st.accounts.length
          ? `<ul class="rows">${st.accounts
              .map(
                (a) => {
                  const dupHtml = manualAccountDup(a)
                  const off = dupHtml.includes('is-dup')
                  return `<li class="row wrap-row ${off ? 'is-off' : ''}">
                  <div class="row-main"><b>${esc(a.name)}</b><span class="muted">${KINDS.find(([k]) => k === a.kind)?.[1] ?? 'Other'}${off ? ' · not counted' : ''}</span></div>
                  <form class="inline" data-form="account-balance" data-id="${a.id}">
                    <input name="balance" inputmode="decimal" value="${a.balance.toFixed(2)}" aria-label="Balance for ${esc(a.name)}" />
                    <button class="btn small" type="submit">Save</button>
                  </form>
                  <button type="button" class="btn ghost small" data-act="account-remove" data-id="${a.id}" aria-label="Remove ${esc(a.name)}">Remove</button>
                  ${dupHtml}
                </li>`
                },
              )
              .join('')}</ul>`
          : empty('No accounts yet.')
      }
    </section>
    <form class="card form-grid" data-form="account-add">
      <h2 class="span-all">Add an account</h2>
      ${field('Name', '<input name="name" required placeholder="Tangerine Savings" />')}
      ${field('Type', `<select name="kind">${KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
      ${field('Balance', '<input name="balance" inputmode="decimal" required placeholder="0.00" />')}
      <button class="btn primary" type="submit">Add account</button>
    </form>`
}

/* ---------------- Cash flow ---------------- */

function flowRow(l: FlowLine): string {
  const rep = replacedBy(s(), l)
  return `<li class="row ${lineCounts(s(), l) ? '' : 'is-off'}">
    <div class="row-main"><b>${esc(l.name)}</b><span class="muted">${esc(l.category || 'Other')}${l.note ? ` · ${esc(l.note)}` : ''}${rep ? ` · <span class="pill">not counted: tracked as pending ${esc(rep.name)} below</span>` : ''}</span></div>
    <input class="amount" data-change="flow-amount" data-id="${l.id}" inputmode="decimal" value="${l.amount.toFixed(2)}" aria-label="${esc(l.name)} per month" />
    <label class="toggle" title="Count this line in totals"><input type="checkbox" data-change="flow-counted" data-id="${l.id}" ${l.counted ? 'checked' : ''} /><span>Counted</span></label>
    <button type="button" class="btn ghost small" data-act="flow-remove" data-id="${l.id}">Remove</button>
  </li>`
}

export function renderCashflow(): string {
  const st = s()
  const inc = income(st)
  const out = costs(st)
  const section = (type: 'income' | 'cost', title: string) => {
    const lines = st.cashflow.filter((l) => l.type === type && l.counted)
    return `<article class="card">
      <header class="card-head"><h2>${title}</h2><b>${maskedMoney(sum(lines.filter((l) => lineCounts(st, l)).map((l) => l.amount)))}<span class="muted"> /mo</span></b></header>
      ${lines.length ? `<ul class="rows">${lines.map(flowRow).join('')}</ul>` : empty(`No ${type === 'income' ? 'income' : 'costs'} yet.`)}
    </article>`
  }
  const off = st.cashflow.filter((l) => !l.counted)
  const cats = [...new Set(st.cashflow.map((l) => l.category).filter(Boolean))]
  return `
    ${pageHead('Cash flow', 'What comes in and goes out each month')}
    <section class="kpis three">
      ${kpi('Income', maskedMoney(inc), 'per month', 'pos')}
      ${kpi('Costs', maskedMoney(out), 'per month')}
      ${kpi('Left over', signed(inc - out), 'per month', tone(inc - out))}
    </section>
    <section class="grid-2">${section('income', 'Income')}${section('cost', 'Costs')}</section>
    ${renderPending('full')}
    ${
      off.length
        ? `<article class="card muted-card"><header class="card-head"><h2>Not counted</h2><span class="muted">${maskedMoney(sum(off.map((l) => l.amount)))} /mo · left out of every total</span></header>
            <ul class="rows">${off.map(flowRow).join('')}</ul></article>`
        : ''
    }
    <form class="card form-grid" data-form="flow-add">
      <h2 class="span-all">Add a monthly line</h2>
      ${field('Name', '<input name="name" required placeholder="Phone bill" />')}
      ${field('Amount / month', '<input name="amount" inputmode="decimal" required placeholder="0.00" />')}
      ${field('Type', '<select name="type"><option value="cost">Cost</option><option value="income">Income</option></select>')}
      ${field('Category', `<input name="category" list="flow-cats" placeholder="Monthly expenses" /><datalist id="flow-cats">${cats.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>`)}
      <button class="btn primary" type="submit">Add line</button>
    </form>
    ${renderRecurring()}`
}

/* ---------------- Budget ---------------- */

let budgetView = monthKey()

function shiftMonth(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

export function renderBudget(): string {
  const st = s()
  const b = budgetMonth(st, budgetView)
  const isNow = budgetView === monthKey()
  const catNames = st.budget.categories.map((c) => c.name)
  const costCats = [...new Set(st.cashflow.filter((l) => l.counted && l.type === 'cost').map((l) => l.category || 'Other'))]
  return `
    ${pageHead(
      'Budget',
      'Spending against your monthly plan',
      `<div class="month-nav"><button type="button" class="btn ghost small" data-act="budget-month" data-n="-1" aria-label="Previous month">‹</button><b>${monthText(budgetView)}</b><button type="button" class="btn ghost small" data-act="budget-month" data-n="1" aria-label="Next month" ${isNow ? 'disabled' : ''}>›</button></div>`,
    )}
    <section class="kpis three">
      ${kpi('Planned', maskedMoney(b.planned), `${b.rows.length} categor${b.rows.length === 1 ? 'y' : 'ies'}`)}
      ${kpi('Spent', maskedMoney(b.spent), linked() ? `${maskedMoney(b.bankSpent)} from bank · ${maskedMoney(round2(b.spent - b.bankSpent))} logged` : `${b.spends.length} entr${b.spends.length === 1 ? 'y' : 'ies'}`)}
      ${kpi('Remaining', signed(b.planned - b.spent), b.other ? `${maskedMoney(b.other)} not in a category` : 'this month', tone(b.planned - b.spent))}
    </section>
    <section class="card">
      <header class="card-head"><h2>Categories</h2></header>
      ${
        b.rows.length
          ? `<ul class="rows">${b.rows
              .map((r) => {
                const over = r.spent > r.monthly
                return `<li class="row budget-row">
                  <div class="row-main"><b>${esc(r.name)}</b><span class="${over ? 'neg' : 'muted'}">${maskedMoney(r.spent)} of ${maskedMoney(r.monthly)}${over ? ` · ${maskedMoney(r.spent - r.monthly)} over` : ''}</span></div>
                  ${meter(r.spent, r.monthly, over ? 'neg' : '')}
                  <button type="button" class="btn ghost small" data-act="budget-cat-remove" data-id="${r.id}">Remove</button>
                </li>`
              })
              .join('')}</ul>`
          : `${empty('No categories yet.')}${costCats.length ? `<button type="button" class="btn wrap" data-act="budget-from-costs">Create categories from my monthly costs (${costCats.map(esc).join(', ')})</button>` : ''}`
      }
      ${
        b.unbudgeted.length
          ? `<h3>Not in a budget category</h3><ul class="rows">${b.unbudgeted
              .map(
                (u) => `<li class="row"><div class="row-main"><b>${esc(u.name)}</b><span class="muted">${maskedMoney(u.spent)} this month${linked() ? ` · about ${maskedMoney(bankAverage(u.name))}/mo from bank (3-month average)` : ''}</span></div>
                  ${u.name && u.name !== 'No category' ? `<button type="button" class="btn small" data-act="bank-cat-add" data-name="${esc(u.name)}">Add as category</button>` : ''}</li>`,
              )
              .join('')}</ul>`
          : ''
      }
      <form class="form-grid compact" data-form="budget-cat-add">
        ${field('Category', '<input name="name" required placeholder="Groceries" />')}
        ${field('Monthly budget', '<input name="monthly" inputmode="decimal" required placeholder="300" />')}
        <button class="btn" type="submit">Add category</button>
      </form>
    </section>
    <section class="card">
      <header class="card-head"><div><h2>Logged by you · ${monthText(budgetView)}</h2>${linked() ? '<p class="muted">Manual entries. One that matches a bank transaction (same amount within 3 days) is not counted again.</p>' : ''}</div><b>${maskedMoney(round2(b.spent - b.bankSpent))}</b></header>
      ${
        b.spends.length
          ? `<ul class="rows">${[...b.spends]
              .sort((x, y) => (x.date < y.date ? 1 : -1))
              .map(
                (x) => `<li class="row ${b.dups.has(x.id) ? 'is-off' : ''}">
                  <div class="row-main"><b>${esc(x.label)}</b><span class="muted">${dateText(x.date)} · ${x.category ? esc(x.category) : 'No category'}${b.dups.has(x.id) ? ' · matches a bank transaction, not counted' : ''}</span></div>
                  <b class="num">${maskedMoney(x.amount)}</b>
                  <button type="button" class="btn ghost small" data-act="spend-remove" data-id="${x.id}">Remove</button>
                </li>`,
              )
              .join('')}</ul>`
          : empty(isNow ? 'Nothing logged this month yet.' : 'Nothing logged this month.')
      }
      <form class="form-grid compact" data-form="spend-add">
        ${field('What', '<input name="label" required placeholder="Groceries" />')}
        ${field('Amount', '<input name="amount" inputmode="decimal" required placeholder="0.00" />')}
        ${field('Category', `<select name="category"><option value="">No category</option>${catNames.map((c) => `<option>${esc(c)}</option>`).join('')}</select>`)}
        ${field('Date', `<input name="date" type="date" value="${isNow ? today() : `${budgetView}-01`}" />`)}
        <button class="btn primary" type="submit">Log spending</button>
      </form>
    </section>
    ${renderBankTransactions(budgetView)}`
}

const round2 = (n: number) => Math.round(n * 100) / 100

/* ---------------- Debt ---------------- */

export function renderDebt(): string {
  const st = s()
  const cards = st.credit.cards.filter((c) => c.charges.some((x) => !x.paid))
  return `
    ${pageHead('Debt', 'What you owe', `<div class="head-total"><span>Total owed</span><b>${maskedMoney(liabilities(st))}</b>${linked() ? '<span class="muted">incl. linked cards</span>' : ''}</div>`)}
    <section class="card">
      ${
        st.debts.length
          ? `<ul class="rows">${st.debts
              .map(
                (d) => `<li class="row">
                  <div class="row-main"><b>${esc(d.name)}</b><span class="muted">${liabilities(st) ? Math.round((d.balance / liabilities(st)) * 100) : 0}% of what you owe · manual</span></div>
                  <form class="inline" data-form="debt-balance" data-id="${d.id}">
                    <input name="balance" inputmode="decimal" value="${d.balance.toFixed(2)}" aria-label="Balance for ${esc(d.name)}" />
                    <button class="btn small" type="submit">Save</button>
                  </form>
                  <button type="button" class="btn ghost small" data-act="debt-remove" data-id="${d.id}">Remove</button>
                </li>`,
              )
              .join('')}</ul>`
          : empty('No debts. Nice.')
      }
      ${cards.length ? `<p class="muted small-note">Credit card balances are tracked under Credit and also count against net worth.</p>` : ''}
    </section>
    <form class="card form-grid" data-form="debt-add">
      <h2 class="span-all">Add a debt</h2>
      ${field('Name', '<input name="name" required placeholder="Student loan" />')}
      ${field('Owed', '<input name="balance" inputmode="decimal" required placeholder="0.00" />')}
      <button class="btn primary" type="submit">Add debt</button>
    </form>
    ${renderLinkedLiabilities()}`
}

/* ---------------- handlers ---------------- */

export const financeHandlers: Handlers = {
  submit: {
    'account-add': (_f, d) => {
      const balance = parseAmount(d.get('balance'))
      const name = str(d, 'name')
      if (!name || balance == null) return
      const kind = (str(d, 'kind') as AccountKind) || 'chequing'
      s().accounts.push({ id: uid(), name, kind, balance })
      commit()
    },
    'account-balance': (f, d) => {
      const a = s().accounts.find((x) => x.id === f.dataset.id)
      const v = parseAmount(d.get('balance'))
      if (!a || v == null) return
      a.balance = v
      commit()
    },
    'flow-add': (_f, d) => {
      const name = str(d, 'name')
      const amount = parseAmount(d.get('amount'))
      if (!name || amount == null || amount < 0) return
      s().cashflow.push({ id: uid(), name, amount, type: str(d, 'type') === 'income' ? 'income' : 'cost', category: str(d, 'category'), counted: true, note: '' })
      commit()
    },
    'budget-cat-add': (_f, d) => {
      const name = str(d, 'name')
      const monthly = parseAmount(d.get('monthly'))
      if (!name || monthly == null || monthly < 0) return
      s().budget.categories.push({ id: uid(), name, monthly })
      commit()
    },
    'spend-add': (_f, d) => {
      const label = str(d, 'label')
      const amount = parseAmount(d.get('amount'))
      if (!label || amount == null || amount < 0) return
      s().budget.spends.push({ id: uid(), label, amount, date: str(d, 'date') || today(), category: str(d, 'category') })
      commit()
    },
    'debt-add': (_f, d) => {
      const name = str(d, 'name')
      const balance = parseAmount(d.get('balance'))
      if (!name || balance == null) return
      s().debts.push({ id: uid(), name, balance })
      commit()
    },
    'debt-balance': (f, d) => {
      const x = s().debts.find((y) => y.id === f.dataset.id)
      const v = parseAmount(d.get('balance'))
      if (!x || v == null) return
      x.balance = v
      commit()
    },
  },
  click: {
    'account-remove': (el) => {
      s().accounts = s().accounts.filter((a) => a.id !== el.dataset.id)
      commit()
    },
    'flow-remove': (el) => {
      s().cashflow = s().cashflow.filter((l) => l.id !== el.dataset.id)
      commit()
    },
    'budget-month': (el) => {
      const next = shiftMonth(budgetView, Number(el.dataset.n))
      if (next > monthKey()) return
      budgetView = next
      rerender()
    },
    'budget-from-costs': () => {
      const groups = new Map<string, number>()
      for (const l of s().cashflow.filter((x) => x.counted && x.type === 'cost')) groups.set(l.category || 'Other', (groups.get(l.category || 'Other') ?? 0) + l.amount)
      for (const [name, monthly] of groups) s().budget.categories.push({ id: uid(), name, monthly: Math.round(monthly * 100) / 100 })
      commit()
    },
    'budget-cat-remove': (el) => {
      s().budget.categories = s().budget.categories.filter((c) => c.id !== el.dataset.id)
      commit()
    },
    'spend-remove': (el) => {
      s().budget.spends = s().budget.spends.filter((x) => x.id !== el.dataset.id)
      commit()
    },
    'debt-remove': (el) => {
      s().debts = s().debts.filter((x) => x.id !== el.dataset.id)
      commit()
    },
  },
  change: {
    'flow-amount': (el) => {
      const l = s().cashflow.find((x) => x.id === el.dataset.id)
      const v = parseAmount(el.value)
      if (!l || v == null || v < 0) return
      l.amount = v
      commit()
    },
    'flow-counted': (el) => {
      const l = s().cashflow.find((x) => x.id === el.dataset.id)
      if (!l) return
      l.counted = (el as HTMLInputElement).checked
      commit()
    },
  },
}
