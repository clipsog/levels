import { useEffect, useRef } from 'react'
import type { Handlers } from '@/ui'
import { overviewHandlers, renderOverview } from '@/views/overview'
import { financeHandlers, renderAccounts, renderBudget, renderCashflow, renderDebt } from '@/views/finance'
import { creditHandlers, renderCredit } from '@/views/credit'
import { bindInvestingDom, investingHandlers, renderInvesting } from '@/views/investing'
import { linkedHandlers } from '@/views/linked-ui'
import { pendingHandlers } from '@/views/pending'
import { investAccountHandlers } from '@/views/invest-accounts'
import { syncHandlers } from '@/sync'

export type LegacyView = 'overview' | 'accounts' | 'cashflow' | 'budget' | 'debt' | 'credit' | 'investing'

const RENDERERS: Record<LegacyView, () => string> = {
  overview: renderOverview,
  accounts: renderAccounts,
  cashflow: renderCashflow,
  budget: renderBudget,
  debt: renderDebt,
  credit: renderCredit,
  investing: renderInvesting,
}

const HANDLERS: Handlers[] = [
  overviewHandlers,
  financeHandlers,
  creditHandlers,
  investingHandlers,
  linkedHandlers,
  pendingHandlers,
  investAccountHandlers,
  syncHandlers as Handlers,
]

function findHandler<K extends keyof Handlers>(kind: K, name: string) {
  for (const h of HANDLERS) {
    const fn = h[kind]?.[name]
    if (fn) return fn as NonNullable<Handlers[K]>[string]
  }
  return undefined
}

/**
 * Hosts the unmigrated manual views (when src/read-only.ts READ_ONLY = false)
 * so they keep working unchanged while React owns the shell, LockScreen, and BankView.
 */
export function LegacyViewHost({ view, version }: { view: LegacyView; version: number }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = RENDERERS[view]()
    if (view === 'investing') bindInvestingDom(el)
  }, [view, version])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onClick = (event: MouseEvent) => {
      const actEl = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')
      if (!actEl) return
      const fn = findHandler('click', actEl.dataset.act ?? '')
      if (fn) {
        event.preventDefault()
        fn(actEl)
      }
    }
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target as HTMLFormElement
      const fn = findHandler('submit', form.dataset.form ?? '')
      if (!fn) return
      event.preventDefault()
      fn(form, new FormData(form))
    }
    const onChange = (event: Event) => {
      const target = event.target as HTMLInputElement
      const fn = findHandler('change', target.dataset?.change ?? '')
      if (fn) fn(target)
    }
    el.addEventListener('click', onClick)
    el.addEventListener('submit', onSubmit)
    el.addEventListener('change', onChange)
    return () => {
      el.removeEventListener('click', onClick)
      el.removeEventListener('submit', onSubmit)
      el.removeEventListener('change', onChange)
    }
  }, [])

  return <div ref={ref} className="legacy-host" />
}
