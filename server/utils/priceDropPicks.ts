import { EXCLUDED_FLAGS } from './crossStoreValue.js'
import { parseGrams, WEIGHT_BASED_CATEGORIES } from './normalizeProduct.js'
import { canonicalWeightGrams } from './productMatchKey.js'
import { sanitizeDescription } from './sanitizeDescription.js'
import type { PriceVsOwnMedianRow } from './priceVsOwnMedian.js'
import type { ProductRecord } from '../types/index.js'

// ADR-131: the product boxes on the store cards. For each store and each product type this picks at
// most ONE product, by Erik's rules (2026-12-28):
//   1. its price today is at least 30% below its own usual price at that store (ADR-084's median);
//   2. its usual price is in the top half for its type and size at that store;
//   3. of those, the highest usual price for the smallest amount wins: per gram, and for edibles, which
//      have no honest weight (ADR-072), per milligram of THC.
// A type where nothing passes gets no pick. Only prices inside ONE store are ever compared.
//
// The per-amount figure only decides which product is shown. It is never written to the output, so no
// surface can print a $/gram or a THC claim from it. Rule 3 looks for the HIGHEST figure, and a size
// that was read wrong gives exactly that, so every size with a doubt is left out and counted.

export const MIN_DROP = 0.3

// Fixed order, also the order of the boxes on a card.
export const PICK_CATEGORIES = ['Flower', 'Pre-Rolls', 'Vaporizers', 'Concentrate', 'Edible'] as const

// Washington's limit for one package of a cannabis edible. A higher figure on a menu is a typing
// mistake or a total that includes other cannabinoids.
const MAX_EDIBLE_THC_MG = 100

export interface PriceDropPick {
  dispensaryId: string
  productId: string
  name: string
  category: string
  // the store's own size label; '' for edibles, where that label is the weight of the package (".1g",
  // "N/A") and says nothing about the product
  option: string
  currentPrice: number
  medianPrice: number
  pctVsMedian: number
}

export interface PriceDropPicksReport {
  picks: PriceDropPick[]
  // Stores with any product at least 1% below its usual price. Such a store keeps its card on the home
  // page without a posted deal, also when none of its products earns a box (ADR-088, kept by ADR-131).
  storesWithDrops: string[]
  consideredCount: number
  bigDropCount: number
  unclearSizeCount: number
  blockedNameCount: number
  onlyOneOfItsSizeCount: number
  lowerHalfCount: number
}

// Packs that parsePackCount can't count ("Twin Pack", "2 cones", "2 x 0.5g"). Their size label may be
// the weight of one piece, so they are in doubt.
const PACK_IN_WORDS =
  /\b(?:twin|duo|double|triple|two|three|four|five|six|ten|multi)[\s-]*(?:packs?|pk)\b|\b(?:bundle|duo)\b|\b\d+\s*x\s*\d*\.?\d+\s*g\b|\b\d+\s*(?:cones|blunts|pre-?rolls)\b/i

type ProductFacts = Pick<ProductRecord, 'name' | 'category' | 'packCount' | 'thc' | 'flags'>

const near = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b) <= 0.02

// Every weight a product name states, in grams: "3.5g", "1/8 oz". Milligrams are left to the edibles
// check: on other products "100mg" is usually a cannabinoid figure.
function gramsInName(name: string): number[] {
  const found = name.match(/(?:\d+\s*\/\s*\d+|\d*\.?\d+)\s*(?:grams?|g|ounces?|oz)\b/gi) ?? []
  return found.map((text) => parseGrams(text)).filter((g): g is number => g !== null && g > 0)
}

function thcMgOf(product: ProductFacts): number | null {
  const thc = product.thc
  if (!thc || !/^milligrams?$/i.test(thc.unit) || thc.low !== thc.high) return null
  const mg = thc.high
  if (!Number.isFinite(mg) || mg <= 0 || mg > MAX_EDIBLE_THC_MG) return null
  // When the name states the THC too, the two must agree: some menus give the figure for one piece.
  const stated = product.name.match(/(\d+(?:\.\d+)?)\s*mg\s*(?:of\s+)?thc\b(?!\s*[:/])/i)
  if (stated) return near(Number(stated[1]), mg) ? mg : null
  const otherCannabinoid = /\b(cbd|cbg|cbn|cbc|thcv|thca)\b|\d\s*:\s*\d/i.test(product.name)
  if (!otherCannabinoid) {
    const inName = [...product.name.matchAll(/(\d+(?:\.\d+)?)\s*mg\b/gi)].map((m) => Number(m[1]))
    if (inName.length > 0 && !inName.some((n) => near(n, mg))) return null
  }
  return mg
}

// How much of the product one price buys: grams, or milligrams of THC for an edible. null = in doubt.
export function pickAmount(product: ProductFacts, option: string, optionCount: number): number | null {
  if (product.category === 'Edible') return optionCount === 1 ? thcMgOf(product) : null
  if (!WEIGHT_BASED_CATEGORIES.has(product.category)) return null
  if (product.flags.some((f) => EXCLUDED_FLAGS.has(f) || f === 'unverified-pack')) return null
  const grams = canonicalWeightGrams(option)
  if (grams === null) return null
  const inName = gramsInName(product.name)
  const pack = product.packCount ?? 1
  if (pack === 1 && PACK_IN_WORDS.test(product.name)) return null
  if (inName.length > 0 && !inName.some((g) => near(g, grams) || near(g * pack, grams))) return null
  return grams
}

function middle(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function buildPriceDropPicks(
  compared: PriceVsOwnMedianRow[],
  productOf: (row: PriceVsOwnMedianRow) => ProductFacts | undefined,
): PriceDropPicksReport {
  const optionCounts = new Map<string, number>()
  const productKey = (r: PriceVsOwnMedianRow) => `${r.dispensaryId}::${r.productId}`
  for (const row of compared) {
    optionCounts.set(productKey(row), (optionCounts.get(productKey(row)) ?? 0) + 1)
  }

  const storesWithDrops = new Set<string>()
  const groups = new Map<string, Array<{ row: PriceVsOwnMedianRow; amount: number }>>()
  let consideredCount = 0
  let bigDropCount = 0
  let unclearSizeCount = 0
  let blockedNameCount = 0
  let onlyOneOfItsSizeCount = 0
  let lowerHalfCount = 0

  for (const row of compared) {
    if (Math.round(row.pctVsMedian * -100) >= 1) storesWithDrops.add(row.dispensaryId)
    if (!(PICK_CATEGORIES as readonly string[]).includes(row.category)) continue
    consideredCount++
    const bigDrop = row.pctVsMedian <= -MIN_DROP
    if (bigDrop) bigDropCount++
    const product = productOf(row)
    const amount = product ? pickAmount(product, row.option, optionCounts.get(productKey(row)) ?? 1) : null
    if (amount === null) {
      if (bigDrop) unclearSizeCount++
      continue
    }
    const key = `${row.dispensaryId}|${row.category}|${amount}`
    const group = groups.get(key)
    if (group) group.push({ row, amount })
    else groups.set(key, [{ row, amount }])
  }

  const best = new Map<string, { row: PriceVsOwnMedianRow; perAmount: number }>()
  for (const group of groups.values()) {
    const middlePrice = middle(group.map((g) => g.row.medianPrice))
    for (const { row, amount } of group) {
      if (row.pctVsMedian > -MIN_DROP) continue
      if (group.length < 2) {
        onlyOneOfItsSizeCount++
        continue
      }
      if (row.medianPrice < middlePrice) {
        lowerHalfCount++
        continue
      }
      // a product name is the store's own text, like a deal description, and goes by the same word
      // list (ADR-035): a health claim or a name aimed at children is not shown
      if (sanitizeDescription(row.name) === '') {
        blockedNameCount++
        continue
      }
      const key = `${row.dispensaryId}|${row.category}`
      const perAmount = row.medianPrice / amount
      const leader = best.get(key)
      if (!leader || beats(row, perAmount, leader)) best.set(key, { row, perAmount })
    }
  }

  const rank = (category: string) => (PICK_CATEGORIES as readonly string[]).indexOf(category)
  const picks = [...best.values()]
    .map(({ row }) => ({
      dispensaryId: row.dispensaryId,
      productId: row.productId,
      name: sanitizeDescription(row.name),
      category: row.category,
      option: row.category === 'Edible' ? '' : row.option,
      currentPrice: row.currentPrice,
      medianPrice: row.medianPrice,
      pctVsMedian: row.pctVsMedian,
    }))
    .sort(
      (a, b) =>
        (a.dispensaryId < b.dispensaryId ? -1 : a.dispensaryId > b.dispensaryId ? 1 : 0) ||
        rank(a.category) - rank(b.category),
    )

  return {
    picks,
    storesWithDrops: [...storesWithDrops].sort(),
    consideredCount,
    bigDropCount,
    unclearSizeCount,
    blockedNameCount,
    onlyOneOfItsSizeCount,
    lowerHalfCount,
  }
}

// Highest usual price for the amount; on a tie the most dollars saved, then a fixed order so the same
// prices always give the same pick.
function beats(
  row: PriceVsOwnMedianRow,
  perAmount: number,
  leader: { row: PriceVsOwnMedianRow; perAmount: number },
): boolean {
  if (perAmount !== leader.perAmount) return perAmount > leader.perAmount
  const saved = row.medianPrice - row.currentPrice
  const leaderSaved = leader.row.medianPrice - leader.row.currentPrice
  if (saved !== leaderSaved) return saved > leaderSaved
  if (row.productId !== leader.row.productId) return row.productId < leader.row.productId
  return row.option < leader.row.option
}
