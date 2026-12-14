import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBanks, monogram, toneOf, type BankInfo } from '@/banks'
import { Badge } from '@/components/obsidian/badge'
import { loadLinked } from '@/linked'
import { rerender } from '@/store'

/** Polls GET /api/banks: every 2 s while a bank is syncing, every 20 s otherwise. Reloads bank data when a run ends. */
export function useBanks(): { banks: BankInfo[] | null; refresh: () => Promise<void>; error: boolean } {
  const [banks, setBanks] = useState<BankInfo[] | null>(null)
  const [error, setError] = useState(false)
  const wasRunning = useRef(false)

  const refresh = useCallback(async () => {
    const list = await fetchBanks()
    setError(list === null)
    if (list) setBanks(list)
    const running = !!list?.some((b) => b.running)
    if (wasRunning.current && !running) {
      await loadLinked()
      rerender()
    }
    wasRunning.current = running
  }, [])

  useEffect(() => {
    let stop = false
    let id: number | undefined
    const tick = async () => {
      await refresh()
      if (stop) return
      id = window.setTimeout(tick, wasRunning.current ? 2_000 : 20_000)
    }
    void tick()
    return () => {
      stop = true
      window.clearTimeout(id)
    }
  }, [refresh])

  return { banks, refresh, error }
}

/** Local monogram badge (no logos are fetched from anywhere). */
export function BankMonogram({ bank, size = 'md' }: { bank: Pick<BankInfo, 'id' | 'name'>; size?: 'sm' | 'md' }) {
  const tone = toneOf(bank.id)
  return (
    <span
      aria-hidden="true"
      className={`grid place-items-center shrink-0 rounded-xl font-semibold border ${size === 'sm' ? 'size-8 text-[0.7rem]' : 'size-10 text-xs'}`}
      style={{ color: tone, backgroundColor: `${tone}1f`, borderColor: `${tone}40` }}
    >
      {monogram(bank.name)}
    </span>
  )
}

export function BetaBadge({ bank }: { bank: Pick<BankInfo, 'beta'> }) {
  if (!bank.beta) return null
  return (
    <Badge
      variant="outline"
      className="bg-[#f2b54a]/10 text-[#f2b54a] border-[#f2b54a]/25 text-[0.68rem] px-1.5 py-0 font-medium"
      title="Auto-connect has not been tried on this bank's real site yet. It may need a second try or may not read every page."
    >
      Beta · untested
    </Badge>
  )
}
