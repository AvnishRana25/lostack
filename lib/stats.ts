/** How sure a share of `n` runs can make you, at 95%. Wilson's interval, which still behaves at 0 and at `n` of `n`. */
export function wilson(hits: number, n: number): { low: number; high: number } {
  if (n === 0) return { low: 0, high: 1 }
  const z = 1.959964
  const share = hits / n
  const spread = z * Math.sqrt((share * (1 - share)) / n + (z * z) / (4 * n * n))
  const middle = share + (z * z) / (2 * n)
  const clamp = (x: number) => Math.min(1, Math.max(0, x / (1 + (z * z) / n)))
  return { low: clamp(middle - spread), high: clamp(middle + spread) }
}
export const percent = (share: number) => `${Math.round(share * 100)}%`
/** “10 of 20 (50%, likely between 30% and 70%)” */
export function shareText(hits: number, n: number): string {
  if (n === 0) return 'no runs'
  const { low, high } = wilson(hits, n)
  return `${hits} of ${n} (${percent(hits / n)}, likely between ${percent(low)} and ${percent(high)})`
}
export const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)
export function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length / 2
  return Number.isInteger(middle) ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[Math.floor(middle)]!
}
