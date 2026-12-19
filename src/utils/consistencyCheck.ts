/** Sanity‑check utility for verifying that the pie‑chart total matches the
 * line/graph‑chart total. Both visualizations should derive from the same
 * aggregated data source and present identical sums.
 *
 * Used to catch drift between the two charts after live price updates.
 */

export interface ConsistencyResult {
  consistent: boolean
  pieTotal: number
  graphTotal: number
  difference: number
  tolerance: number
  details: string[]
}

/** Compare the pie‑chart total against the graph‑chart total.
 * Returns true when the absolute difference is within `tolerance` (default 0.01). */
export function checkChartConsistency({
  pieTotal,
  graphTotal,
  tolerance = 0.01,
}: {
  pieTotal: number
  graphTotal: number
  tolerance?: number
}): ConsistencyResult {
  const details: string[] = []
  const difference = Math.round((pieTotal - graphTotal) * 100) / 100
  const consistent = Math.abs(difference) <= tolerance

  details.push(`Pie chart total: ${pieTotal.toFixed(2)}`)
  details.push(`Graph chart total: ${graphTotal.toFixed(2)}`)
  details.push(`Difference: ${difference >= 0 ? '+' : ''}${difference.toFixed(2)}`)
  details.push(`Within tolerance (±${tolerance.toFixed(2)}): ${consistent ? 'YES' : 'NO'}`)

  if (!consistent) {
    details.push('WARNING: Pie and graph chart totals do not match.')
  }

  return { consistent, pieTotal, graphTotal, difference, tolerance, details }
}

/** Log consistency issues to the console (useful during development). */
export function assertChartConsistency(result: ConsistencyResult): void {
  if (!result.consistent) {
    console.warn('[consistencyCheck] Chart totals mismatch:', result.details.join(' | '))
  }
}
