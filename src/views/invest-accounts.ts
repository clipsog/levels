import { countedInvestAccounts } from '../calc'
import { dateText, esc, parseAmount, round, str, today, uid } from '../format'
import { autoMatchInvestment, instShort, investDuplicateOf, linked, linkedOf } from '../linked'
import type { InvestAccount } from '../state'
import { commit, maskedMoney, s } from '../store'
import { field, type Handlers } from '../ui'

const SUBTYPES: Array<[string, string]> = [
  ['tfsa', 'TFSA'],
  ['rrsp', 'RRSP'],
  ['fhsa', 'FHSA'],
  ['non-registered', 'Non-registered'],
  ['other', 'Other'],
]
const subText = (v: string) => SUBTYPES.find(([k]) => k === v)?.[1] ?? v
const manualLabel = (a: InvestAccount) => `manual - until ${esc(a.institution || 'it')} is linked`

function accountRow(a: InvestAccount): string {
  const dup = investDuplicateOf(s(), a)
  const pref = s().linkedPrefs.dupOf[a.id]
  const cands = linkedOf('investment')
  const dupUi =
    linked() && (dup || cands.length)
      ? `<div class="dup ${dup ? 'is-dup' : ''}"><p>${
          dup
            ? `Your linked <b>${esc(dup.name)}${dup.mask ? ` ••${esc(dup.mask)}` : ''}</b> (${maskedMoney(dup.balance)}) is this account, so Levels uses the linked balance and leaves this manual entry out of totals.`
            : `Counted on its own. If ${esc(a.institution || 'this account')} gets linked, Levels will switch to the linked balance automatically.`
        }</p><select data-change="dup-of" data-id="${a.id}" aria-label="Linked account for ${esc(a.name)}">
          <option value="none" ${pref === 'none' ? 'selected' : ''}>Not linked yet (count this manual balance)</option>
          ${cands.map((l) => `<option value="${l.id}" ${dup?.id === l.id ? 'selected' : ''}>Same as ${esc(instShort(l.institution))} ${esc(l.name)}${l.mask ? ` ••${esc(l.mask)}` : ''}${!pref && autoMatchInvestment(a)?.id === l.id ? ' (auto)' : ''}</option>`).join('')}
        </select></div>`
      : ''
  return `<li class="row wrap-row ${dup ? 'is-off' : ''}">
    <div class="row-main"><b>${esc(a.name)} <span class="pill">${manualLabel(a)}</span></b><span class="muted">${subText(a.subtype)} · as of ${dateText(a.asOf)}${dup ? ' · not counted (linked)' : ' · counts in investments'}</span></div>
    <form class="inline" data-form="invacct-balance" data-id="${a.id}">
      <span class="ccy">CAD</span>
      <input name="balance" inputmode="decimal" value="${a.balance.toFixed(2)}" aria-label="Balance for ${esc(a.name)}" />
      <button class="btn primary small" type="submit">Update</button>
    </form>
    <button type="button" class="btn ghost small" data-act="invacct-remove" data-id="${a.id}" aria-label="Remove ${esc(a.name)}">Remove</button>
    ${dupUi}
  </li>`
}

export function renderInvestAccounts(): string {
  const accts = s().investing.accounts
  const total = round(countedInvestAccounts(s()).reduce((x, a) => x + a.balance, 0))
  return `<section class="card">
    <header class="card-head"><div><h2>Investment accounts</h2><p class="muted">Whole-account balances you enter yourself. They count in Investments and net worth.</p></div><b>${maskedMoney(total)}</b></header>
    ${accts.length ? `<ul class="rows">${accts.map(accountRow).join('')}</ul>` : ''}
    <details class="add-invacct" ${accts.length ? '' : 'open'}><summary>Add an investment account</summary>
      <form class="form-grid compact" data-form="invacct-add">
        ${field('Name', '<input name="name" required placeholder="Wealthsimple TFSA" />')}
        ${field('Institution', '<input name="institution" placeholder="Wealthsimple" />')}
        ${field('Type', `<select name="subtype">${SUBTYPES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}
        ${field('Balance (CAD)', '<input name="balance" inputmode="decimal" required placeholder="0.00" />')}
        <button class="btn" type="submit">Add account</button>
      </form>
    </details>
  </section>`
}

const acct = (id?: string) => s().investing.accounts.find((a) => a.id === id)

export const investAccountHandlers: Handlers = {
  submit: {
    'invacct-balance': (f, d) => {
      const a = acct(f.dataset.id)
      const n = parseAmount(d.get('balance'))
      if (!a || n == null || n < 0) return
      a.balance = round(n)
      a.asOf = today()
      const at = new Date().toISOString()
      const last = a.updates[a.updates.length - 1]
      if (last && new Date(last.at).toDateString() === new Date().toDateString()) Object.assign(last, { at, amount: a.balance })
      else a.updates.push({ at, amount: a.balance })
      commit()
    },
    'invacct-add': (_f, d) => {
      const name = str(d, 'name')
      const n = parseAmount(d.get('balance'))
      if (!name || n == null || n < 0) return
      s().investing.accounts.push({ id: uid(), name, institution: str(d, 'institution'), subtype: str(d, 'subtype') || 'other', balance: round(n), asOf: today(), updates: [{ at: new Date().toISOString(), amount: round(n) }] })
      commit()
    },
  },
  click: {
    'invacct-remove': (el) => {
      const a = acct(el.dataset.id)
      if (!a || !confirm(`Remove ${a.name}?`)) return
      s().investing.accounts = s().investing.accounts.filter((x) => x.id !== a.id)
      commit()
    },
  },
}
