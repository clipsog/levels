import { linkedCards, linkedLoans } from '../calc'
import { dateText, esc, round, uid } from '../format'
import {
  ago,
  autoMatchAccount,
  cardDuplicateOf,
  categoryOf,
  DEFAULT_CATEGORIES,
  duplicateOf,
  INCOME,
  instShort,
  linked,
  linkedOf,
  merchantKey,
  recurring,
  TRANSFER,
  type LinkedAccount,
} from '../linked'
import { commit, rerender, maskedMoney, s } from '../store'
import type { Account, CreditCard } from '../state'
import { empty, meter, syncBadge, type Handlers } from '../ui'

const label = (a: LinkedAccount) => `${a.name}${a.mask ? ` ••${a.mask}` : ''}`
const SUBTYPE: Record<string, string> = { checking: 'Chequing', savings: 'Savings', 'credit card': 'Credit card', rrsp: 'RRSP', tfsa: 'TFSA' }
const subtypeText = (a: LinkedAccount) => SUBTYPE[a.subtype] ?? (a.subtype ? a.subtype[0].toUpperCase() + a.subtype.slice(1) : a.class)
const FEEDS: Record<string, string> = { cash: 'Cash', liability: 'Credit & debt', investment: 'Investing' }

/* ---------------- Accounts ---------------- */

export function renderLinkedAccounts(): string {
  const l = linked()
  if (!l) return `<section class="card connect"><div><b>Bank accounts</b><p class="muted">No bank data imported yet. Press Sync to pull your bank data.</p></div></section>`
  const groups = l.institutions
    .map((inst) => {
      const accts = l.accounts.filter((a) => a.institution === inst.name)
      return `<div class="inst">
        <div class="inst-head"><b>${esc(instShort(inst.name))}</b><span class="muted">${esc(inst.status)} · synced ${ago(l.syncedAt)}</span></div>
        <ul class="rows">${accts
          .map(
            (a) => `<li class="row">
              <div class="row-main"><b>${esc(a.name)}</b><span class="muted">${subtypeText(a)}${a.mask ? ` · ••${esc(a.mask)}` : ''} · counts in ${FEEDS[a.class] ?? a.class}</span></div>
              <div class="amount-col"><b class="num ${a.class === 'liability' && a.balance > 0 ? 'neg' : ''}">${a.class === 'liability' ? '−' : ''}${maskedMoney(a.balance)}</b>${a.available != null && a.available !== a.balance ? `<span class="muted">${maskedMoney(a.available)} available</span>` : ''}</div>
            </li>`,
          )
          .join('')}</ul>
      </div>`
    })
    .join('')
  return `<section class="card">
    <header class="card-head"><div><h2>Linked accounts</h2><p class="muted">Read-only from your bank connections</p></div>${syncBadge()}</header>
    ${groups}
  </section>`
}

/** Shown under a manual account: whether it duplicates a linked account, and a selector to change that. */
export function manualAccountDup(a: Account): string {
  const l = linked()
  if (!l) return ''
  const dup = duplicateOf(s(), a)
  const auto = autoMatchAccount(a)
  const pref = s().linkedPrefs.dupOf[a.id]
  const options = [
    `<option value="none" ${pref === 'none' ? 'selected' : ''}>Not a linked account (count it)</option>`,
    ...linkedOf('cash').map((x) => `<option value="${x.id}" ${dup?.id === x.id ? 'selected' : ''}>Same as ${x.name.toLowerCase().startsWith(instShort(x.institution).toLowerCase()) ? '' : esc(instShort(x.institution)) + ' '}${esc(label(x))}${!pref && auto?.id === x.id ? ' (auto)' : ''}</option>`),
  ].join('')
  const why = dup
    ? `Looks like your linked <b>${esc(label(dup))}</b>${Math.abs(dup.balance - a.balance) < 0.02 ? ' (same balance)' : ` (bank balance ${maskedMoney(dup.balance)})`}. Levels uses the bank balance and leaves this manual entry out of totals so it isn't counted twice.`
    : 'Counted separately from your linked accounts.'
  return `<div class="dup ${dup ? 'is-dup' : ''}"><p>${why}</p><select data-change="dup-of" data-id="${a.id}" aria-label="Is ${esc(a.name)} the same as a linked account?">${options}</select></div>`
}

/* ---------------- Credit & debt ---------------- */

export function cardDup(c: CreditCard): string {
  if (!linked()) return ''
  const dup = cardDuplicateOf(s(), c)
  const pref = s().linkedPrefs.dupOf[c.id]
  const options = [
    `<option value="none" ${pref === 'none' ? 'selected' : ''}>Not linked (use manual charges)</option>`,
    ...linkedCards().map((x) => `<option value="${x.id}" ${dup?.id === x.id ? 'selected' : ''}>Same as ${esc(label(x))}</option>`),
  ].join('')
  return `<div class="dup ${dup ? 'is-dup' : ''}"><p>${
    dup
      ? `Same card as your linked <b>${esc(label(dup))}</b>. Owing uses the bank balance (${maskedMoney(dup.balance)}); manual charges below aren't added on top.`
      : 'Not matched to a linked card; manual charges count toward what you owe.'
  }</p><select data-change="dup-of" data-id="${c.id}" aria-label="Linked card">${options}</select></div>`
}

export function renderLinkedCards(): string {
  const l = linked()
  const cards = linkedCards()
  if (!l || !cards.length) return ''
  return cards
    .map((c) => {
      const limit = c.limitEstimate ? Math.round(c.limitEstimate / 50) * 50 : null
      const util = limit ? (c.balance / limit) * 100 : null
      const txs = l.transactions.filter((t) => t.accountId === c.id).slice(0, 6)
      return `<article class="card">
        <header class="card-head"><div><h2>${esc(c.name)}</h2><p class="muted">${esc(instShort(c.institution))} ••${esc(c.mask)} · linked, read-only · synced ${ago(l.syncedAt)}</p></div>
          <div class="head-total"><span>Balance</span><b>${maskedMoney(c.balance)}</b></div></header>
        ${
          util != null
            ? `<div class="util"><span>Utilization ${util < 1 && util > 0 ? '<1' : Math.round(util)}% of about ${maskedMoney(limit ?? 0, true)} limit (estimated from ${maskedMoney(c.available ?? 0)} available)</span>${meter(c.balance, limit ?? 0, util > 30 ? 'neg' : 'pos')}</div>`
            : ''
        }
        <p class="muted small-note">${c.nextPaymentDue ? `Payment due ${dateText(c.nextPaymentDue)}${c.minimumPayment ? ` · minimum ${maskedMoney(c.minimumPayment)}` : ''}` : 'The bank did not report a due date or minimum payment.'}${c.apr ? ` · APR ${c.apr}%` : ''}</p>
        <h3>Recent card activity</h3>
        ${
          txs.length
            ? `<ul class="rows">${txs
                .map((t) => `<li class="row"><div class="row-main"><b>${esc(t.merchant || t.name)}</b><span class="muted">${dateText(t.date)}${t.pending ? ' · pending' : ''}</span></div><b class="num ${t.amount < 0 ? '' : 'pos'}">${t.amount < 0 ? '' : '+'}${maskedMoney(Math.abs(t.amount))}</b></li>`)
                .join('')}</ul>`
            : empty('No recent activity.')
        }
      </article>`
    })
    .join('')
}

export function renderLinkedLiabilities(): string {
  const l = linked()
  const list = [...linkedCards(), ...linkedLoans()]
  if (!l || !list.length) return ''
  return `<section class="card"><header class="card-head"><div><h2>Linked credit & loans</h2><p class="muted">Read-only · synced ${ago(l.syncedAt)}</p></div></header>
    <ul class="rows">${list
      .map((a) => `<li class="row"><div class="row-main"><b>${esc(a.name)}</b><span class="muted">${esc(instShort(a.institution))} · ${subtypeText(a)} ••${esc(a.mask)}</span></div><b class="num neg">${maskedMoney(a.balance)}</b></li>`)
      .join('')}</ul></section>`
}

/* ---------------- Budget ---------------- */

const MERCHANT_KEY = 'levels-cat-by-merchant'
const byMerchant = () => localStorage.getItem(MERCHANT_KEY) !== '0'

export function categoryOptions(current: string): string {
  const names = [...new Set([...s().budget.categories.map((c) => c.name), ...DEFAULT_CATEGORIES.filter((c) => c !== INCOME && c !== TRANSFER), current])].filter(Boolean)
  names.sort((a, b) => a.localeCompare(b))
  return [...names, TRANSFER, INCOME].map((n) => `<option ${n === current ? 'selected' : ''}>${esc(n)}</option>`).join('')
}

export function renderBankTransactions(month: string): string {
  const l = linked()
  if (!l) return ''
  const txs = l.transactions.filter((t) => t.date.slice(0, 7) === month && t.amount < 0)
  const accts = new Map(l.accounts.map((a) => [a.id, a]))
  return `<section class="card">
    <header class="card-head"><div><h2>Bank transactions</h2><p class="muted">Money out this month from linked accounts. Pick a category to fix one; transfers are not spending.</p></div>${syncBadge()}</header>
    <label class="toggle remember"><input type="checkbox" data-change="cat-by-merchant" ${byMerchant() ? 'checked' : ''} /><span>Apply category changes to every transaction from the same merchant</span></label>
    ${
      txs.length
        ? `<ul class="rows">${txs
            .map((t) => {
              const cat = categoryOf(s(), t)
              const a = accts.get(t.accountId)
              return `<li class="row tx ${cat === TRANSFER ? 'is-off' : ''}">
                <div class="row-main"><b>${esc(t.merchant || t.name)}</b><span class="muted">${dateText(t.date)}${t.pending ? ' · pending' : ''} · ${a ? esc(instShort(a.institution)) + ' ••' + esc(a.mask) : ''}</span></div>
                <select data-change="tx-cat" data-id="${t.id}" aria-label="Category">${categoryOptions(cat)}</select>
                <b class="num">${maskedMoney(-t.amount)}</b>
              </li>`
            })
            .join('')}</ul>`
        : empty('No bank transactions this month.')
    }
  </section>`
}

/** 3-month average bank spend per category (for "add as budget category"). */
export function bankAverage(cat: string): number {
  const l = linked()
  if (!l) return 0
  const now = new Date()
  const start = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 3, 1)).toISOString().slice(0, 10)
  const end = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0)).toISOString().slice(0, 10)
  const total = l.transactions
    .filter((t) => t.amount < 0 && t.date >= start && t.date <= end && categoryOf(s(), t).toLowerCase() === cat.toLowerCase())
    .reduce((a, t) => a - t.amount, 0)
  return round(total / 3)
}

/* ---------------- Cash flow ---------------- */

export function renderRecurring(): string {
  const l = linked()
  if (!l) return ''
  const dismissed = new Set(s().linkedPrefs.dismissed)
  const items = recurring(s()).filter((r) => !dismissed.has(r.key))
  const lines = s().cashflow
  const matchLine = (lbl: string) => {
    const w = lbl.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2)
    return lines.find((ln) => w.some((x) => ln.name.toLowerCase().includes(x)))
  }
  const row = (r: (typeof items)[number]) => {
    const m = matchLine(r.label)
    return `<li class="row">
      <div class="row-main"><b>${esc(r.label)}</b><span class="muted">${r.count}× in ${r.months} of the last 3 months · ${esc(r.category)}${m ? ` · matches your line “${esc(m.name)}” (${maskedMoney(m.amount)})` : ''}</span></div>
      <b class="num ${r.type === 'income' ? 'pos' : ''}">${maskedMoney(r.monthly)}<span class="muted"> /mo</span></b>
      ${m ? '' : `<button type="button" class="btn small" data-act="rec-add" data-key="${esc(r.key)}">Add as line</button>`}
      <button type="button" class="btn ghost small" data-act="rec-dismiss" data-key="${esc(r.key)}">Dismiss</button>
    </li>`
  }
  const inc = items.filter((r) => r.type === 'income')
  const out = items.filter((r) => r.type === 'cost')
  return `<section class="card suggest">
    <header class="card-head"><div><h2>Detected from your bank</h2><p class="muted">Repeating money in and out over the last 3 full months, averaged per month. Suggestions only. Your lines above are not changed.</p></div>${syncBadge()}</header>
    <h3>Income · about ${maskedMoney(inc.reduce((a, r) => a + r.monthly, 0))} /mo</h3>
    ${inc.length ? `<ul class="rows">${inc.map(row).join('')}</ul>` : empty('Nothing repeating.')}
    <h3>Costs · about ${maskedMoney(out.reduce((a, r) => a + r.monthly, 0))} /mo</h3>
    ${out.length ? `<ul class="rows">${out.map(row).join('')}</ul>` : empty('Nothing repeating.')}
    <p class="muted small-note">Transfers between your own accounts and e-Transfers are left out. Change a transaction's category in Budget to include it.</p>
  </section>`
}

/* ---------------- Investing ---------------- */

export function renderLinkedInvestments(): string {
  const l = linked()
  const accts = linkedOf('investment')
  if (!l || !accts.length) return ''
  return `<section class="card">
    <header class="card-head"><div><h2>Linked investment accounts</h2><p class="muted">Read-only from your bank connections · synced ${ago(l.syncedAt)}</p></div></header>
    <ul class="rows">${accts
      .map((a) => {
        const hs = l.holdings.filter((h) => h.accountId === a.id)
        return `<li class="row"><div class="row-main"><b>${esc(a.name)}</b><span class="muted">${esc(instShort(a.institution))} · ${subtypeText(a)} ••${esc(a.mask)} · ${hs.length ? `${hs.length} position${hs.length === 1 ? '' : 's'}` : 'no positions reported'}</span></div><b class="num">${maskedMoney(a.balance)}</b></li>
        ${hs.map((h) => `<li class="row sub-row"><div class="row-main"><b>${esc(h.ticker || h.name)}</b><span class="muted">${h.qty} × ${h.price != null ? maskedMoney(h.price) : '—'}${h.cost != null ? ` · cost ${maskedMoney(h.cost)}` : ''}</span></div><b class="num">${maskedMoney(h.value)}</b></li>`).join('')}`
      })
      .join('')}</ul>
  </section>`
}

/* ---------------- Bank view (read-only mode) ---------------- */

/** All linked transactions, newest first, read-only (no category selects). */
export function renderAllTransactions(): string {
  const l = linked()
  if (!l) return ''
  const txs = [...l.transactions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const shown = txs.slice(0, 300)
  const accts = new Map(l.accounts.map((a) => [a.id, a]))
  return `<section class="card">
    <header class="card-head"><div><h2>Transactions</h2><p class="muted">All linked transactions, newest first${txs.length > shown.length ? ` · showing the latest ${shown.length} of ${txs.length}` : ''}</p></div>${syncBadge()}</header>
    ${
      shown.length
        ? `<ul class="rows">${shown
            .map((t) => {
              const a = accts.get(t.accountId)
              return `<li class="row"><div class="row-main"><b>${esc(t.merchant || t.name)}</b><span class="muted">${dateText(t.date)}${t.pending ? ' · pending' : ''} · ${a ? esc(instShort(a.institution)) + ' ••' + esc(a.mask) : ''} · ${esc(categoryOf(s(), t))}</span></div><b class="num ${t.amount < 0 ? '' : 'pos'}">${t.amount < 0 ? '' : '+'}${maskedMoney(Math.abs(t.amount))}</b></li>`
            })
            .join('')}</ul>`
        : empty('No transactions yet.')
    }
  </section>`
}

/** The whole read-only Bank view: linked accounts, cards & loans, investments, transactions. */
export function renderBankView(): string {
  return `${renderLinkedAccounts()}${renderLinkedCards()}${renderLinkedLiabilities()}${renderLinkedInvestments()}${renderAllTransactions()}`
}

/* ---------------- handlers ---------------- */

export const linkedHandlers: Handlers = {
  change: {
    'dup-of': (el) => {
      s().linkedPrefs.dupOf[el.dataset.id ?? ''] = el.value
      commit()
    },
    'cat-by-merchant': (el) => {
      localStorage.setItem(MERCHANT_KEY, (el as HTMLInputElement).checked ? '1' : '0')
      rerender()
    },
    'tx-cat': (el) => {
      const t = linked()?.transactions.find((x) => x.id === el.dataset.id)
      if (!t) return
      const p = s().linkedPrefs
      if (byMerchant()) {
        p.merchantCategory[merchantKey(t)] = el.value
        for (const x of linked()?.transactions ?? []) if (merchantKey(x) === merchantKey(t)) delete p.txCategory[x.id]
      } else {
        p.txCategory[t.id] = el.value
      }
      commit()
    },
  },
  click: {
    'rec-add': (el) => {
      const r = recurring(s()).find((x) => x.key === el.dataset.key)
      if (!r) return
      s().cashflow.push({ id: uid(), name: r.label, type: r.type, amount: r.monthly, category: r.type === 'income' ? 'Income' : r.category, counted: true, note: 'Added from bank data' })
      commit()
    },
    'rec-dismiss': (el) => {
      s().linkedPrefs.dismissed.push(el.dataset.key ?? '')
      commit()
    },
    'bank-cat-add': (el) => {
      const name = el.dataset.name ?? ''
      if (!name || s().budget.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return
      s().budget.categories.push({ id: uid(), name, monthly: Math.max(0, Math.round(bankAverage(name))) })
      commit()
    },
  },
}
