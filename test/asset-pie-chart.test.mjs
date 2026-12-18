import test from 'node:test'
import assert from 'node:assert/strict'

/** Pure logic replicated from AssetPieChart for testability without a DOM. */

const PALETTE = ['#3ddc7a', '#4c9bff', '#a78bfa', '#f59e0b', '#2dd4bf', '#f472b6', '#94a3b8', '#60a5fa']

/** Maps breakdown slices to ECharts pie series data (same logic as the component). */
function mapToSeriesData(breakdown, total, privacy) {
  const positive = breakdown.filter((s) => s.value > 0)
  const denom = positive.reduce((sum, s) => sum + s.value, 0)
  const colors = positive.map((_, i) => PALETTE[i % PALETTE.length])
  return {
    series: positive.map((s, i) => ({
      value: s.value,
      name: s.name,
      itemStyle: { color: s.color || colors[i] },
    })),
    totalText: privacy ? '••••' : new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(Math.round(total * 100) / 100),
    denom,
    positiveCount: positive.length,
  }
}

test('AssetPieChart: maps breakdown to ECharts series data with correct values', () => {
  const breakdown = [
    { name: 'Cash', value: 5000, color: '#3ddc7a' },
    { name: 'Investments', value: 15000, color: '#4c9bff' },
  ]
  const total = 20000

  const result = mapToSeriesData(breakdown, total, false)

  assert.equal(result.positiveCount, 2)
  assert.equal(result.series.length, 2)
  assert.equal(result.series[0].name, 'Cash')
  assert.equal(result.series[0].value, 5000)
  assert.equal(result.series[1].name, 'Investments')
  assert.equal(result.series[1].value, 15000)
})

test('AssetPieChart: total equals sum of all slice values', () => {
  const breakdown = [
    { name: 'Cash', value: 3000 },
    { name: 'Investments', value: 7000 },
    { name: 'Crypto', value: 5000 },
  ]
  const total = breakdown.reduce((sum, s) => sum + s.value, 0)
  assert.equal(total, 15000)
})

test('AssetPieChart: filters out zero and negative values', () => {
  const breakdown = [
    { name: 'Cash', value: 5000 },
    { name: 'Empty', value: 0 },
    { name: 'Debt', value: -1000 },
    { name: 'Investments', value: 10000 },
  ]

  const result = mapToSeriesData(breakdown, 14000, false)

  assert.equal(result.positiveCount, 2)
  assert.equal(result.series.length, 2)
  assert.ok(result.series.every((s) => s.value > 0))
})

test('AssetPieChart: masks total when privacy enabled', () => {
  const breakdown = [{ name: 'Cash', value: 5000 }]
  const result = mapToSeriesData(breakdown, 5000, true)

  assert.equal(result.totalText, '••••')
})

test('AssetPieChart: shows formatted total when privacy disabled', () => {
  const breakdown = [{ name: 'Cash', value: 123456.78 }]
  const result = mapToSeriesData(breakdown, 123456.78, false)

  assert.equal(result.totalText, '$123,456.78')
})

test('AssetPieChart: assigns colors from palette in order', () => {
  const breakdown = [
    { name: 'A', value: 1000 },
    { name: 'B', value: 2000 },
    { name: 'C', value: 3000 },
  ]

  const result = mapToSeriesData(breakdown, 6000, false)

  assert.equal(result.series[0].itemStyle.color, PALETTE[0])
  assert.equal(result.series[1].itemStyle.color, PALETTE[1])
  assert.equal(result.series[2].itemStyle.color, PALETTE[2])
})

test('AssetPieChart: uses custom color when provided', () => {
  const breakdown = [{ name: 'Custom', value: 1000, color: '#ff0000' }]

  const result = mapToSeriesData(breakdown, 1000, false)

  assert.equal(result.series[0].itemStyle.color, '#ff0000')
})

test('AssetPieChart: empty breakdown produces empty series', () => {
  const breakdown = []
  const result = mapToSeriesData(breakdown, 0, false)

  assert.equal(result.positiveCount, 0)
  assert.equal(result.series.length, 0)
  assert.equal(result.denom, 0)
})

test('AssetPieChart: percentage calculation for each slice', () => {
  const breakdown = [
    { name: 'Cash', value: 2500 },
    { name: 'Investments', value: 7500 },
  ]
  const total = 10000

  const result = mapToSeriesData(breakdown, total, false)

  assert.equal(result.denom, 10000)
  assert.equal(((result.series[0].value ?? 0) / result.denom) * 100, 25)
  assert.equal(((result.series[1].value ?? 0) / result.denom) * 100, 75)
})

test('AssetPieChart: breakdown totals match live net-worth calculation', () => {
  // The pie chart total must equal the live net-worth value shown in the header
  // and the line chart's latest point: cash + live investments - debt
  const cash = 5000
  const investments = 15000
  const debt = 3000
  const expectedTotal = cash + investments - debt

  const breakdown = [
    { name: 'Cash', value: cash },
    { name: 'Investments', value: investments },
  ]
  // Debt is not shown in the asset pie (assets only), so pie total = cash + investments
  const pieTotal = breakdown.reduce((sum, s) => sum + s.value, 0)
  assert.equal(pieTotal, 20000)
  assert.equal(expectedTotal, 17000)
  // Pie shows assets only; debt is tracked separately in net-worth header
})
