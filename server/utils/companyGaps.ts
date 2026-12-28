import type { Disparity, DisparityStore } from '../types/index.js'
import { loadStoreDirectory, type DirectoryStore } from './storeDirectory.js'
import { escapeHtml, isRenderableDisparity, storeName, NO_STORE_NAMES, type StoreNames } from './ssrPage.js'

// Price gaps between different companies, and apart from them the gaps between two stores of one
// company (ADR-140). Most same-product matches are inside one chain, because its stores buy the same
// products, so without this split the price pages mostly compared a chain with itself.

export interface Gap {
  row: Disparity
  cheapest: DisparityStore
  priciest: DisparityStore
  spread: number
  spreadPct: number
}

let directoryById: Map<string, DirectoryStore> | null = null
function directoryStore(storeId: string): DirectoryStore | undefined {
  if (directoryById === null) {
    try {
      directoryById = new Map(loadStoreDirectory().stores.map((s) => [s.id, s]))
    } catch {
      directoryById = new Map() // no list → every store counts as its own company
    }
  }
  return directoryById.get(storeId)
}

// Stores with one website are one company. Nothing is guessed from a name. Two names with one owner
// still count as two companies: they set their prices under their own name.
export function companyOf(storeId: string): string {
  const website = directoryStore(storeId)?.website
  if (website === undefined) return storeId
  try {
    return new URL(website).hostname.replace(/^www\./, '')
  } catch {
    return storeId
  }
}

function gap(row: Disparity, cheapest: DisparityStore, priciest: DisparityStore): Gap {
  const spread = Math.round((priciest.price - cheapest.price) * 100) / 100
  return { row, cheapest, priciest, spread, spreadPct: cheapest.price > 0 ? spread / cheapest.price : 0 }
}

/** More than one company sells it. */
export function isBetweenCompanies(row: Disparity): boolean {
  return new Set(row.storesCarrying.map((s) => companyOf(s.dispensaryId))).size > 1
}

/** The widest gap between stores of two different companies; null when there is none. */
export function companyGap(row: Disparity): Gap | null {
  let best: Gap | null = null
  for (const low of row.storesCarrying) {
    for (const high of row.storesCarrying) {
      if (high.price <= low.price || companyOf(low.dispensaryId) === companyOf(high.dispensaryId)) continue
      if (best === null || high.price - low.price > best.priciest.price - best.cheapest.price) best = gap(row, low, high)
    }
  }
  return best
}

/** The widest gap between two stores of one company; null when there is none. */
export function insideCompanyGap(row: Disparity): Gap | null {
  let best: Gap | null = null
  for (const low of row.storesCarrying) {
    for (const high of row.storesCarrying) {
      if (high.price <= low.price || companyOf(low.dispensaryId) !== companyOf(high.dispensaryId)) continue
      if (best === null || high.price - low.price > best.priciest.price - best.cheapest.price) best = gap(row, low, high)
    }
  }
  return best
}

export interface CompanyRollups {
  /** comparisons with at least two companies, and with one */
  between: number
  inside: number
  storeCount: number
  byCategory: { category: string; count: number; avgSpreadPct: number; storeCount: number }[]
  byStore: { dispensaryId: string; disparityCount: number; timesCheapest: number }[]
}

/** The counts for the price pages. `byCategory` and `byStore` count only rows with two companies. */
export function companyRollups(all: Disparity[]): CompanyRollups {
  const rows = all.filter(isRenderableDisparity)
  const between = rows.filter(isBetweenCompanies)
  const categories = new Map<string, { count: number; sum: number; stores: Set<string> }>()
  const stores = new Map<string, { count: number; cheapest: number }>()
  for (const row of between) {
    const cat = categories.get(row.category) ?? { count: 0, sum: 0, stores: new Set<string>() }
    cat.count++
    cat.sum += companyGap(row)?.spreadPct ?? 0 // one price everywhere is a comparison too
    const low = Math.min(...row.storesCarrying.map((s) => s.price))
    for (const s of row.storesCarrying) {
      cat.stores.add(s.dispensaryId)
      const store = stores.get(s.dispensaryId) ?? { count: 0, cheapest: 0 }
      store.count++
      const undercuts = row.storesCarrying.some(
        (o) => o.price > s.price && companyOf(o.dispensaryId) !== companyOf(s.dispensaryId),
      )
      if (s.price === low && undercuts) store.cheapest++
      stores.set(s.dispensaryId, store)
    }
    categories.set(row.category, cat)
  }
  return {
    between: between.length,
    inside: rows.length - between.length,
    storeCount: new Set(rows.flatMap((r) => r.storesCarrying.map((s) => s.dispensaryId))).size,
    byCategory: [...categories].map(([category, c]) => ({
      category,
      count: c.count,
      avgSpreadPct: c.sum / c.count,
      storeCount: c.stores.size,
    })),
    byStore: [...stores].map(([dispensaryId, s]) => ({
      dispensaryId,
      disparityCount: s.count,
      timesCheapest: s.cheapest,
    })),
  }
}

// ---- tax ----

const includesTax = (storeId: string): boolean => directoryStore(storeId)?.pricesIncludeTax === true

/** The higher price is known to include tax and the lower isn't, so part of the gap can be tax. */
export function taxMayDiffer(g: Gap): boolean {
  return includesTax(g.priciest.dispensaryId) && !includesTax(g.cheapest.dispensaryId)
}

/** What is known about tax for the stores a page quotes. Only a store's own words count. */
export function taxNoteHtml(storeIds: Iterable<string>, names: StoreNames = NO_STORE_NAMES): string {
  const ids = [...new Set(storeIds)]
  if (ids.length === 0) return ''
  const known = ids.filter(includesTax).map((id) => escapeHtml(storeName(id, names)))
  const said =
    known.length === 0
      ? 'Gmas List has found no statement from these stores on whether their menu prices include tax.'
      : `${known.join(' and ')} ${known.length === 1 ? 'says its prices' : 'say their prices'} include all taxes. ` +
        'Gmas List has found no statement on it from the other stores.'
  return `
      <p><strong>Tax:</strong> ${said} Washington adds a 37% cannabis tax and sales tax, so part of a gap can be tax. Ask the store for the price with tax.</p>`
}
