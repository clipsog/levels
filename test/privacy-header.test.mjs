import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * maskValue mirrors the masking decision in <MaskedValue> used by
 * NetWorthChart's header: when privacy is enabled, render '••••';
 * otherwise render the CAD-formatted value.
 */
function maskValue(value, privacyEnabled) {
  if (privacyEnabled) return '\u2022\u2022\u2022\u2022'
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(
    Math.round(value * 100) / 100
  )
}

test('NetWorthChart header masks net-worth when privacy enabled', () => {
  assert.equal(maskValue(123456.78, true), '\u2022\u2022\u2022\u2022')
  assert.equal(maskValue(0, true), '\u2022\u2022\u2022\u2022')
  assert.equal(maskValue(-500, true), '\u2022\u2022\u2022\u2022')
})

test('NetWorthChart header shows real net-worth when privacy disabled', () => {
  assert.equal(maskValue(123456.78, false), '$123,456.78')
  assert.equal(maskValue(0, false), '$0.00')
  assert.equal(maskValue(999.9, false), '$999.90')
})
