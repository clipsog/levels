import { cardOwing, cardsOwing, linkedCards } from '../calc'
import { cardDuplicateOf } from '../linked'
import { cardDup, renderLinkedCards } from './linked-ui'
import { dateText, esc, parseAmount, str, today, uid } from '../format'
import { commit, maskedMoney, s } from '../store'
import type { CreditCard } from '../state'
import { empty, field, kpi, meter, pageHead, type Handlers } from '../ui'

function scoreBand(n: number): string {
  if (n >= 760) return 'Excellent'
  if (n >= 725) return 'Very good'
  if (n >= 660) return 'Good'
  if (n >= 560) return 'Fair'
  return 'Poor'
}

function dueText(card: CreditCard): string {
  if (!card.dueDate) return 'No due date set'
  const days = Math.round((Date.parse(`${card.dueDate}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000)
  if (cardOwing(card) === 0) return `Due ${dateText(card.dueDate)} · paid up`
  if (days < 0) return `<span class="neg">Past due since ${dateText(card.dueDate)}</span>`
  return `Due ${dateText(card.dueDate)}${days <= 7 ? ` · <span class="neg">${days} day${days === 1 ? '' : 's'} left</span>` : ''}`
}

function renderCard(card: CreditCard): string {
  const owing = cardOwing(card)
  const open = card.charges.filter((c) => !c.paid)
  const util = card.limit ? (owing / card.limit) * 100 : null
  return `<article class="card">
    <header class="card-head">
      <div><h2>${esc(card.name)}</h2><p class="muted">${dueText(card)}</p></div>
      <div class="head-total"><span>${cardDuplicateOf(s(), card) ? 'Manual charges' : 'Owing'}</span><b>${maskedMoney(owing)}</b></div>
    </header>
    ${cardDup(card)}
    ${
      util != null
        ? `<div class="util"><span>Utilization ${Math.round(util)}% of ${maskedMoney(card.limit ?? 0, true)}</span>${meter(owing, card.limit ?? 0, util > 30 ? 'neg' : 'pos')}</div>`
        : ''
    }
    <form class="form-grid compact" data-form="card-meta" data-id="${card.id}">
      ${field('Credit limit', `<input name="limit" inputmode="decimal" value="${card.limit ?? ''}" placeholder="Optional" />`)}
      ${field('Statement ends', `<input name="statementEnd" type="date" value="${card.statementEnd}" />`)}
      ${field('Payment due', `<input name="dueDate" type="date" value="${card.dueDate}" />`)}
      <button class="btn" type="submit">Save</button>
    </form>
    <h3>Unpaid charges</h3>
    ${
      open.length
        ? `<ul class="rows">${open
            .map(
              (c) => `<li class="row"><div class="row-main"><b>${esc(c.label)}</b><span class="muted">${dateText(c.date)}</span></div><b class="num">${maskedMoney(c.amount)}</b>
              <button type="button" class="btn ghost small" data-act="charge-remove" data-card="${card.id}" data-id="${c.id}">Remove</button></li>`,
            )
            .join('')}</ul>`
        : empty('Nothing unpaid.')
    }
    <form class="form-grid compact" data-form="charge-add" data-id="${card.id}">
      ${field('Charge', '<input name="label" required placeholder="Groceries" />')}
      ${field('Amount', '<input name="amount" inputmode="decimal" required placeholder="0.00" />')}
      <button class="btn" type="submit">Add charge</button>
      ${owing ? `<button class="btn primary" type="button" data-act="card-pay" data-id="${card.id}">Paid ${maskedMoney(owing)} in full</button>` : ''}
    </form>
    ${
      card.payments.length
        ? `<h3>Payments</h3><ul class="rows">${[...card.payments]
            .reverse()
            .map((p) => `<li class="row"><div class="row-main"><b>${maskedMoney(p.amount)}</b><span class="muted">${dateText(p.date)}${p.note ? ` · ${esc(p.note)}` : ''}</span></div>
              <button type="button" class="btn ghost small" data-act="payment-undo" data-card="${card.id}" data-id="${p.id}">Undo</button></li>`)
            .join('')}</ul>`
        : ''
    }
    <div class="card-foot"><button type="button" class="btn ghost small" data-act="card-remove" data-id="${card.id}">Remove card</button></div>
  </article>`
}

export function renderCredit(): string {
  const st = s()
  const score = st.credit.score
  const hist = st.credit.history
  const prev = hist.length > 1 ? hist[hist.length - 2].score : null
  return `
    ${pageHead('Credit', 'Cards and credit score')}
    <section class="grid-2 score-grid">
      <article class="card">
        <span class="kpi-label">Credit score</span>
        <b class="hero-value">${score ?? '—'}</b>
        <span class="kpi-sub">${score != null ? `${scoreBand(score)}${prev != null ? ` · ${score - prev >= 0 ? '+' : ''}${score - prev} since last update` : ''}` : 'Add your score'}${hist.length ? ` · updated ${dateText(hist[hist.length - 1].date)}` : score != null ? ' · carried over from the old app' : ''}</span>
        ${score != null ? `<div class="score-scale">${meter(score - 300, 600)}<div class="scale-labels"><span>300</span><span>900</span></div></div>` : ''}
        <form class="inline score-form" data-form="score">
          <input name="score" type="number" min="300" max="900" step="1" placeholder="${score ?? 700}" aria-label="New score" required />
          <button class="btn" type="submit">Update score</button>
        </form>
      </article>
      ${kpi('Owing on cards', maskedMoney(cardsOwing(st)), linkedCards().length ? `bank balance of ${linkedCards().length} linked card${linkedCards().length === 1 ? '' : 's'}${st.credit.cards.some((c) => !cardDuplicateOf(st, c)) ? ' + manual cards' : ''}` : `${st.credit.cards.length} card${st.credit.cards.length === 1 ? '' : 's'}`)}
    </section>
    ${renderLinkedCards()}
    ${st.credit.cards.map(renderCard).join('')}
    <form class="card form-grid" data-form="card-add">
      <h2 class="span-all">Add a card</h2>
      ${field('Name', '<input name="name" required placeholder="Visa" />')}
      ${field('Credit limit', '<input name="limit" inputmode="decimal" placeholder="Optional" />')}
      <button class="btn primary" type="submit">Add card</button>
    </form>`
}

const card = (id?: string) => s().credit.cards.find((c) => c.id === id)

export const creditHandlers: Handlers = {
  submit: {
    score: (_f, d) => {
      const n = Number(d.get('score'))
      if (!Number.isFinite(n) || n < 300 || n > 900) return
      s().credit.score = Math.round(n)
      s().credit.history.push({ date: today(), score: Math.round(n) })
      commit()
    },
    'card-add': (_f, d) => {
      const name = str(d, 'name')
      if (!name) return
      s().credit.cards.push({ id: uid(), name, limit: parseAmount(d.get('limit')), statementStart: '', statementEnd: '', dueDate: '', charges: [], payments: [] })
      commit()
    },
    'card-meta': (f, d) => {
      const c = card(f.dataset.id)
      if (!c) return
      c.limit = parseAmount(d.get('limit'))
      c.statementEnd = str(d, 'statementEnd')
      c.dueDate = str(d, 'dueDate')
      commit()
    },
    'charge-add': (f, d) => {
      const c = card(f.dataset.id)
      const amount = parseAmount(d.get('amount'))
      const label = str(d, 'label')
      if (!c || !label || amount == null || amount < 0) return
      c.charges.push({ id: uid(), label, amount, date: today(), paid: false, paymentId: null })
      commit()
    },
  },
  click: {
    'card-pay': (el) => {
      const c = card(el.dataset.id)
      if (!c) return
      const open = c.charges.filter((x) => !x.paid)
      const id = uid()
      c.payments.push({ id, date: today(), amount: cardOwing(c), chargeIds: open.map((x) => x.id), note: '' })
      for (const x of open) {
        x.paid = true
        x.paymentId = id
      }
      commit()
    },
    'payment-undo': (el) => {
      const c = card(el.dataset.card)
      if (!c) return
      for (const x of c.charges) if (x.paymentId === el.dataset.id) {
        x.paid = false
        x.paymentId = null
      }
      c.payments = c.payments.filter((p) => p.id !== el.dataset.id)
      commit()
    },
    'charge-remove': (el) => {
      const c = card(el.dataset.card)
      if (!c) return
      c.charges = c.charges.filter((x) => x.id !== el.dataset.id)
      commit()
    },
    'card-remove': (el) => {
      if (!confirm('Remove this card and its history?')) return
      s().credit.cards = s().credit.cards.filter((c) => c.id !== el.dataset.id)
      commit()
    },
  },
}
