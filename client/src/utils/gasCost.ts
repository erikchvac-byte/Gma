import type { Meta } from '../types/index.js'

// Single definition of "usable numeric input" for gas math — DealFeed reuses
// this for the vehicle-MPG fallback decision so the two can't drift.
export function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

// Round-trip gas cost in dollars: (distanceMiles × 2) × (gasPrice / mpg).
// Returns null unless every input is a finite number > 0 — callers render
// the discount alone in that case (no '— … to get there' fragment).
export function roundTripGasCost(distanceMiles: number, gasPrice: number, mpg: number): number | null {
  if (!isPositiveFinite(distanceMiles) || !isPositiveFinite(gasPrice) || !isPositiveFinite(mpg)) {
    return null
  }
  const cost = distanceMiles * 2 * (gasPrice / mpg)
  // valid inputs can still overflow to Infinity — never let that reach display
  return Number.isFinite(cost) ? cost : null
}

// 1.4642857… → '$1.46'
export function formatGasCost(cost: number): string {
  return `$${cost.toFixed(2)}`
}

// A gas price older than this isn't used (ADR-145). EIA publishes a new one every week.
export const GAS_PRICE_VALID_DAYS = 30

// The price for gas math, or null when it is unusable or too old: then no gas figure shows anywhere.
export function currentGasPrice(meta: Meta, now: Date): number | null {
  const age = now.getTime() - Date.parse(meta.gasPriceWeekOf ?? meta.gasPriceUpdatedAt)
  if (!isPositiveFinite(meta.gasPrice) || !(age <= GAS_PRICE_VALID_DAYS * 24 * 60 * 60 * 1000)) return null
  return meta.gasPrice
}
