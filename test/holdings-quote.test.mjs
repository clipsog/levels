import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeQuote,
  formatDailyReturn,
  formatPrice,
  returnColor,
} from '../src/components/holdings/quote.ts'

const base = {
  symbol: 'XEQT',
  resolvedSymbol: 'XEQT',
  regularMarketPrice: 31.5,
  previousClose: 30.0,
}

test('holdings quote: computeQuote derives current price and daily return pct', () => {
  const q = computeQuote(base)
  assert.equal(q?.symbol, 'XEQT')
  assert.equal(q?.currentPrice, 31.5)
  assert.equal(q?.dailyReturnPct, ((31.5 - 30.0) / 30.0) * 100) // +5%
})

test('holdings quote: computeQuote handles negative daily return', () => {
  const q = computeQuote({ ...base, regularMarketPrice: 28.5, previousClose: 30.0 })
  assert.ok(q)
  assert.equal(q.currentPrice, 28.5)
  assert.ok(q.dailyReturnPct < 0)
  assert.equal(q.dailyReturnPct, -5)
})

test('holdings quote: computeQuote returns null when previous close is missing', () => {
  assert.equal(computeQuote({ ...base, previousClose: null }), null)
  assert.equal(computeQuote({ ...base, previousClose: 0 }), null)
})

test('holdings quote: computeQuote returns null when live price is missing', () => {
  assert.equal(computeQuote({ ...base, regularMarketPrice: null }), null)
})

test('holdings quote: computeQuote returns null when price is not finite', () => {
  assert.equal(computeQuote({ ...base, regularMarketPrice: NaN }), null)
  assert.equal(computeQuote({ ...base, previousClose: NaN }), null)
})

test('holdings quote: formatPrice renders CAD currency with two decimals', () => {
  assert.equal(formatPrice(123.45), '$123.45')
  assert.equal(formatPrice(0), '$0.00')
})

test('holdings quote: formatDailyReturn renders signed two-decimal percent', () => {
  assert.equal(formatDailyReturn(5), '+5.00%')
  assert.equal(formatDailyReturn(-2.5), '−2.50%')
  assert.equal(formatDailyReturn(0), '0.00%')
})

test('holdings quote: returnColor is green for positive, red for negative', () => {
  assert.equal(returnColor(1.23), 'text-[#3ddc7a]')
  assert.equal(returnColor(-1.23), 'text-[#f07a6a]')
  assert.equal(returnColor(0), 'text-muted-foreground')
})
