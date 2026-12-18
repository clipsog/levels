import { privacyMode } from '@/store'
import { money } from '@/format'

/**
 * MaskedValue: renders a monetary value normally, or the placeholder
 * "••••" when privacy mode is enabled. Inherits the same tabular-numeric
 * text style as the surrounding numbers so layout stays stable.
 */
export function MaskedValue({ value, whole }: { value: number | string; whole?: boolean }) {
  const masked = privacyMode()
  return (
    <span className="num" aria-hidden={masked ? 'true' : undefined}>
      {masked ? '••••' : typeof value === 'string' ? value : money(value, whole)}
    </span>
  )
}
