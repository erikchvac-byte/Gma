import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { atomicWriteJson } from '../utils/atomicWrite.js'
import {
  readProductsFromDbPath,
  readWindowedObservationsFromDbPath,
  DEFAULT_PRODUCTS_DB_PATH,
} from '../utils/productsDb.js'
import { buildMatchReport, globalMaxObservedAt, globalMaxObservedDay } from '../utils/crossStoreValue.js'
import { buildDealScopeLinks } from '../utils/dealScope.js'
import { buildExtractionHealthReport } from '../utils/extractionHealth.js'
import { buildDisparityRollups, buildStoreGeoLookup } from '../utils/disparityRollups.js'
import {
  comparePricesToOwnMedian,
  reportMovers,
  windowStartDay,
  type PriceProductSeries,
} from '../utils/priceVsOwnMedian.js'
import { buildPriceDropPicks } from '../utils/priceDropPicks.js'
import {
  buildRegionalPriceFloorReport,
  type StoreCategoryPresence,
} from '../utils/regionalPriceFloor.js'
import type { StoreHealthStatus } from '../utils/extractionHealth.js'
import { wrapEnvelope } from '../utils/derivedEnvelope.js'
import { isTakenDown } from '../utils/takenDownStores.js'
import { hasOutdatedMenu } from '../utils/outdatedMenus.js'
import { dutchieProductScrapers } from '../scrapers/dutchie-stores.js'
import { weedmapsProductScrapers, WEEDMAPS_STORES } from '../scrapers/weedmaps-stores.js'
import type { Dispensary } from '../../client/src/types/index.js'

// ADR-077 Phase 1 — local derivation runner (AC3). Runs on the HOME machine only. It reads
// the local products.db, runs the UNCHANGED pure functions (buildMatchReport +
// buildDealScopeLinks — the honesty gates 1–5, EXCLUDED_FLAGS and fix6 all live inside them,
// so behaviour is byte-identical to the old request-time computation), and writes the two
// small DERIVED fact files. Those files — and ONLY those files — are what Render serves. The
// heavy raw dataset never leaves this machine.
//
// Gap-tolerance contract (reconciliation note #2): the DB reader reconstructs the full
// per-observation history in insertion order, so `history.at(-1)` is the true latest and a
// product with no observation on a given day is simply absent from that day — the runner
// never fabricates an unchanged-price observation. Downstream time-range facts must read the
// same way (distinguish "no observation" from "observed, unchanged").

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_DERIVED_DIR = path.join(__dirname, '../data/derived')
const DEFAULT_DATA_PATH = path.join(__dirname, '../data/data.json')

// Read the deals file's dispensaries for the deal→SKU scope join, fail-soft to empty
// (mirrors valueRoute.readDispensaries). deal-scope is precomputed daily (open decision #3).
function readDispensaries(dataPath: string): Dispensary[] {
  if (!existsSync(dataPath)) return []
  try {
    const parsed = JSON.parse(readFileSync(dataPath, 'utf-8'))
    return Array.isArray(parsed?.dispensaries) ? parsed.dispensaries : []
  } catch {
    return []
  }
}

// Stores whose prices no page may quote: taken off the site (ADR-124), or an outdated menu (ADR-129).
const isLeftOut = (storeId: string) => isTakenDown(storeId) || hasOutdatedMenu(storeId)

export interface DeriveOptions {
  dbPath?: string
  dataPath?: string
  derivedDir?: string
}

export interface DeriveOutcome {
  disparities: number
  totalRecords: number
  links: number
  totalDeals: number
  disparitiesPath: string
  dealScopePath: string
  disparityRollupsPath: string
  priceVsOwnMedianPath: string
  regionalPriceFloorPath: string
  priceDropPicksPath: string
  suspectedCount: number
  insufficientHistoryCount: number
  categoryCount: number
  storeCount: number
  priceComparedCount: number
  priceBelowMedianCount: number
  priceAboveMedianCount: number
  priceAtMedianCount: number
  priceBelowFloorCount: number
  regionalClusterCount: number
  regionalFloorCount: number
  regionalSingleStoreFloorCount: number
  regionalUnclusteredStoreCount: number
  regionalSuppressedGapClusterCount: number
  priceDropPickCount: number
  priceDropPickStoreCount: number
}

// The product-scraper roster (AC1) — every store actively attempted, not just ids that happen
// to have observation rows in products.db (a zero-history store must still be evaluated; see
// the story's grounding section for why caravan-cannabis-burlington/the-vault-silvana motivated
// this). Both registries are plain object literals with no top-level side effects — importing
// them for their keys does not trigger any scrape.
function productScraperRoster(): string[] {
  return [...new Set([...Object.keys(dutchieProductScrapers), ...Object.keys(weedmapsProductScrapers)])]
}

// `openProductsDb` creates a fresh, empty SQLite file if `dbPath` doesn't exist yet — so a
// misconfigured/wrong PRODUCTS_DB_PATH doesn't throw, it just opens a legitimately-empty DB.
// Reading the previously-committed disparities.json's totalRecords is the only way to catch
// that: a total collapse to zero against a previously-populated dataset is the signature of a
// wrong path or empty DB, not a real one-day loss of every record. Refuse to overwrite in that
// case rather than silently pushing empty facts to the site (see readProductsFromDbPath).
// The committed file is envelope-shaped (derivation-1.1) — the count now lives under `.data`.
function readPreviousTotalRecords(disparitiesPath: string): number {
  if (!existsSync(disparitiesPath)) return 0
  try {
    const parsed = JSON.parse(readFileSync(disparitiesPath, 'utf-8'))
    return typeof parsed?.data?.totalRecords === 'number' ? parsed.data.totalRecords : 0
  } catch {
    return 0
  }
}

export function deriveFacts(opts: DeriveOptions = {}): DeriveOutcome {
  const dbPath = opts.dbPath ?? DEFAULT_PRODUCTS_DB_PATH
  const dataPath = opts.dataPath ?? DEFAULT_DATA_PATH
  const derivedDir = opts.derivedDir ?? DEFAULT_DERIVED_DIR

  mkdirSync(derivedDir, { recursive: true })

  const disparitiesPath = path.join(derivedDir, 'disparities.json')
  const dealScopePath = path.join(derivedDir, 'deal-scope.json')
  const disparityRollupsPath = path.join(derivedDir, 'disparity-rollups.json')
  const priceVsOwnMedianPath = path.join(derivedDir, 'price-vs-own-median.json')
  const regionalPriceFloorPath = path.join(derivedDir, 'regional-price-floor.json')
  const priceDropPicksPath = path.join(derivedDir, 'price-drop-picks.json')

  const collected = readProductsFromDbPath(dbPath)
  // These stores stay out of every price file (ADR-124, ADR-129). They are still
  // collected, so the health report below looks at everything that was.
  const productsFile: typeof collected = {
    ...collected,
    products: Object.fromEntries(
      Object.entries(collected.products).filter(([, r]) => !isLeftOut(r.dispensaryId)),
    ),
  }
  // Gate 6 (oracle-freshness-gate): pass the data-derived global max observed day explicitly so
  // the freshness gate is never silently off in production. A stale prior-day price from a store
  // that stopped being scraped can no longer set a cross-store low / floor across ANY
  // disparity-derived fact (all read report.disparities).
  const freshnessAnchor = globalMaxObservedDay(productsFile) ?? undefined
  // ADR-119: when the newest price in the DB was seen. Stamped on every served price fact.
  const observedThrough = globalMaxObservedAt(productsFile)
  const report = buildMatchReport(productsFile, { freshnessAnchor })

  const previousTotalRecords = readPreviousTotalRecords(disparitiesPath)
  if (previousTotalRecords > 0 && report.totalRecords === 0) {
    throw new Error(
      `refusing to write derived facts: '${dbPath}' produced 0 records but the previously ` +
        `committed disparities.json had ${previousTotalRecords} — this looks like a wrong/empty ` +
        `PRODUCTS_DB_PATH, not genuine data loss. Not overwriting the live derived facts.`,
    )
  }

  const dispensaries = readDispensaries(dataPath).filter((d) => !isTakenDown(d.id))
  const dealScope = buildDealScopeLinks({ dispensaries }, productsFile)

  const disparitiesEnvelope = wrapEnvelope(
    report,
    [
      { reason: 'nonComparableCategory', count: report.nonComparableCategoryCount },
      { reason: 'excludedFlag', count: report.excludedFlagCount },
      { reason: 'unmatched', count: report.unmatchedCount },
      { reason: 'stale', count: report.staleRecords },
    ],
    {
      totalRecords: report.totalRecords,
      currentRecords: report.current?.records ?? 0,
      placedRecords: report.placedRecords,
      staleRecords: report.staleRecords,
      disparityCount: report.disparities.length,
    },
    observedThrough,
  )

  const dealScopeEnvelope = wrapEnvelope(
    dealScope,
    [
      { reason: 'unsupportedCategory', count: dealScope.unsupportedCategoryCount },
      { reason: 'unresolved', count: dealScope.unresolvedCount },
      { reason: 'zeroMatch', count: dealScope.zeroMatchCount },
    ],
    {
      totalDeals: dealScope.totalDeals,
      storewideCount: dealScope.storewideCount,
      categoryCount: dealScope.categoryCount,
      linkedSkuCount: dealScope.linkedSkuCount,
      brandCount: dealScope.brandCount,
    },
  )

  atomicWriteJson(disparitiesPath, disparitiesEnvelope)
  atomicWriteJson(dealScopePath, dealScopeEnvelope)

  const today = new Date().toISOString().slice(0, 10)
  // Which stores' collection looks broken. Not written to a file since ADR-134: the area prices
  // below read it (a store in trouble says nothing about what an area lacks), and so does the log.
  const extractionHealth = buildExtractionHealthReport(collected, productScraperRoster(), today)
  const storeStatus = new Map<string, StoreHealthStatus>(
    extractionHealth.entries.map((e) => [e.dispensaryId, e.status]),
  )

  // derivation-1.4: rollups over the ALREADY-computed `report.disparities` (decision A — a
  // separate artifact, no second buildMatchReport call, no mutation of disparities.json).
  // Written last, after every pre-existing write, preserving the ordering discipline from
  // 1.2.5's review (a new fallible step ahead of existing writes could silently drop them).
  const geoLookup = buildStoreGeoLookup(dispensaries, WEEDMAPS_STORES)
  const disparityRollups = buildDisparityRollups(report.disparities, geoLookup)

  const disparityRollupsEnvelope = wrapEnvelope(
    disparityRollups,
    [{ reason: 'missingGeo', count: disparityRollups.missingGeoCount }],
    {
      totalDisparities: disparityRollups.totalDisparities,
      categoryCount: disparityRollups.byCategory.length,
      storeCount: disparityRollups.byStore.length,
    },
    observedThrough,
  )

  atomicWriteJson(disparityRollupsPath, disparityRollupsEnvelope)

  // derivation-2.1: price vs own rolling median (D6/FR13) — the fix6 keystone, and the FIRST real
  // consumer of the (product_key, observedAt) index: a BOUNDED time-range read (readWindowed...),
  // not the whole-file reconstruction the facts above share. Project each parsed
  // ProductOptionObservation DOWN at THIS boundary — the ONLY place the base/special PAIR exists —
  // to a single reduced `effectivePrice` per option-day, so the pure buildPriceVsOwnMedianReport
  // never sees the pair, the banner rate, or potency (decision F, Gate 2/FR16). A reported sold-out
  // offer is dropped (Gate 4, crossStoreValue precedent — an unbuyable price is not a price
  // paid); a null/≤0 effectivePrice is passed THROUGH so the pure fn owns the noUsablePrice
  // count the envelope restates (never invented here). Written LAST, after every pre-existing write,
  // preserving the 1.2.5 write-ordering discipline (a new fallible step must never gate the others).
  const sinceIso = `${windowStartDay(today)}T00:00:00.000Z`
  const windowedRows = readWindowedObservationsFromDbPath(sinceIso, dbPath)
  const priceSeriesByKey = new Map<string, PriceProductSeries>()
  for (const row of windowedRows) {
    if (isLeftOut(row.dispensaryId)) continue
    const key = `${row.dispensaryId}::${row.productId}`
    let s = priceSeriesByKey.get(key)
    if (!s) {
      s = { productId: row.productId, dispensaryId: row.dispensaryId, name: row.name, category: row.category, entries: [] }
      priceSeriesByKey.set(key, s)
    }
    for (const opt of row.options) {
      if (opt.quantityAvailable !== null && opt.quantityAvailable <= 0) continue // Gate 4: sold-out
      const effectivePrice = opt.specialPrice ?? opt.basePrice // Gate 2: single reduced (never the pair)
      s.entries.push({ observedAt: row.observedAt, option: opt.option, effectivePrice })
    }
  }
  const priceComparisons = comparePricesToOwnMedian([...priceSeriesByKey.values()], today)
  const priceVsOwnMedian = reportMovers(priceComparisons)

  const priceVsOwnMedianEnvelope = wrapEnvelope(
    priceVsOwnMedian,
    [
      { reason: 'belowFloor', count: priceVsOwnMedian.belowFloorCount },
      { reason: 'noObservationToday', count: priceVsOwnMedian.noObservationTodayCount },
      { reason: 'atOwnMedian', count: priceVsOwnMedian.atMedianCount },
      { reason: 'noUsablePrice', count: priceVsOwnMedian.noUsablePriceCount },
    ],
    {
      totalProducts: priceVsOwnMedian.totalProducts,
      totalSeries: priceVsOwnMedian.totalSeries,
      comparedCount: priceVsOwnMedian.comparedCount,
      belowMedianCount: priceVsOwnMedian.belowMedianCount,
      aboveMedianCount: priceVsOwnMedian.aboveMedianCount,
    },
  )

  atomicWriteJson(priceVsOwnMedianPath, priceVsOwnMedianEnvelope)

  // derivation-2.3: regional price floor + availability gap (D8/FR15) — the sibling of 1.4
  // and the FINAL Epic-2 accrual fact. A pure consumer of already-in-scope runner inputs: the
  // `report.disparities` oracle (floors, Gate-1-honest by inheritance), the already-built `geoLookup`
  // (the ONLY geo source — AC1), the already-built `storeStatus` map (suspected-store gap
  // suppression), and a NEW narrowed presence projection. Project the full
  // ProductRecord DOWN to `{ dispensaryId, category }` at THIS boundary — the ONLY place the full
  // record is visible — so the pure fn never sees a price, the base/special pair, or potency (decision
  // F, FR16). Written LAST, after every pre-existing write, preserving the 1.2.5 write-ordering
  // discipline (a new fallible step must never gate the others).
  const presence: StoreCategoryPresence[] = Object.values(productsFile.products).map((r) => ({
    dispensaryId: r.dispensaryId,
    category: r.category,
  }))
  const regionalPriceFloor = buildRegionalPriceFloorReport(
    report.disparities,
    presence,
    geoLookup,
    storeStatus,
  )

  const regionalPriceFloorEnvelope = wrapEnvelope(
    regionalPriceFloor,
    [
      { reason: 'unclusteredStore', count: regionalPriceFloor.unclusteredStoreCount },
      { reason: 'suppressedGapCluster', count: regionalPriceFloor.suppressedGapClusterCount },
    ],
    {
      totalClusters: regionalPriceFloor.totalClusters,
      clusteredStoreCount: regionalPriceFloor.clusteredStoreCount,
      totalFloors: regionalPriceFloor.totalFloors,
      singleStoreFloorCount: regionalPriceFloor.singleStoreFloorCount,
      categoryUniverseSize: regionalPriceFloor.categoryUniverse.length,
    },
    observedThrough,
  )

  atomicWriteJson(regionalPriceFloorPath, regionalPriceFloorEnvelope)

  // ADR-131: the products in the boxes on the store cards. Chosen HERE and not on the site, because the
  // "top half for its type and size" rule needs every compared price, the unmoved ones included, and
  // price-vs-own-median.json leaves those out. Written LAST (the 1.2.5 write-ordering discipline).
  const priceDropPicks = buildPriceDropPicks(
    priceComparisons.compared,
    (row) => productsFile.products[`${row.dispensaryId}::${row.productId}`],
  )

  const priceDropPicksEnvelope = wrapEnvelope(
    priceDropPicks,
    [
      { reason: 'unclearSize', count: priceDropPicks.unclearSizeCount },
      { reason: 'blockedName', count: priceDropPicks.blockedNameCount },
      { reason: 'onlyOneOfItsSize', count: priceDropPicks.onlyOneOfItsSizeCount },
      { reason: 'lowerHalf', count: priceDropPicks.lowerHalfCount },
    ],
    {
      considered: priceDropPicks.consideredCount,
      bigDrops: priceDropPicks.bigDropCount,
      picks: priceDropPicks.picks.length,
      storesWithDrops: priceDropPicks.storesWithDrops.length,
    },
    observedThrough,
  )

  atomicWriteJson(priceDropPicksPath, priceDropPicksEnvelope)

  return {
    disparities: report.disparities.length,
    totalRecords: report.totalRecords,
    links: dealScope.links.length,
    totalDeals: dealScope.totalDeals,
    disparitiesPath,
    dealScopePath,
    disparityRollupsPath,
    suspectedCount: extractionHealth.suspectedCount,
    insufficientHistoryCount: extractionHealth.insufficientHistoryCount,
    categoryCount: disparityRollups.byCategory.length,
    storeCount: disparityRollups.byStore.length,
    priceComparedCount: priceVsOwnMedian.comparedCount,
    priceBelowMedianCount: priceVsOwnMedian.belowMedianCount,
    priceAboveMedianCount: priceVsOwnMedian.aboveMedianCount,
    priceAtMedianCount: priceVsOwnMedian.atMedianCount,
    priceBelowFloorCount: priceVsOwnMedian.belowFloorCount,
    priceVsOwnMedianPath,
    regionalPriceFloorPath,
    regionalClusterCount: regionalPriceFloor.totalClusters,
    regionalFloorCount: regionalPriceFloor.totalFloors,
    regionalSingleStoreFloorCount: regionalPriceFloor.singleStoreFloorCount,
    regionalUnclusteredStoreCount: regionalPriceFloor.unclusteredStoreCount,
    regionalSuppressedGapClusterCount: regionalPriceFloor.suppressedGapClusterCount,
    priceDropPicksPath,
    priceDropPickCount: priceDropPicks.picks.length,
    priceDropPickStoreCount: new Set(priceDropPicks.picks.map((p) => p.dispensaryId)).size,
  }
}

function main(): void {
  const r = deriveFacts()
  console.log(`[derive] disparities: ${r.disparities} (from ${r.totalRecords} records) → ${r.disparitiesPath}`)
  console.log(`[derive] deal-scope links: ${r.links} (from ${r.totalDeals} deals) → ${r.dealScopePath}`)
  console.log(
    `[derive] extraction-health: ${r.suspectedCount} suspected, ${r.insufficientHistoryCount} insufficient-history`,
  )
  console.log(
    `[derive] disparity-rollups: ${r.categoryCount} categories, ${r.storeCount} stores → ${r.disparityRollupsPath}`,
  )
  console.log(
    `[derive] price-vs-own-median: ${r.priceBelowMedianCount} below / ${r.priceAboveMedianCount} above own median (${r.priceAtMedianCount} at-median, ${r.priceBelowFloorCount} below-floor) → ${r.priceVsOwnMedianPath}`,
  )
  console.log(
    `[derive] regional-price-floor: ${r.regionalClusterCount} clusters / ${r.regionalFloorCount} floors (${r.regionalSingleStoreFloorCount} single-store, ${r.regionalUnclusteredStoreCount} unclustered, ${r.regionalSuppressedGapClusterCount} gap-suppressed) → ${r.regionalPriceFloorPath}`,
  )
  console.log(
    `[derive] price-drop-picks: ${r.priceDropPickCount} boxes at ${r.priceDropPickStoreCount} stores → ${r.priceDropPicksPath}`,
  )
  console.log('[derive] ✓ derived facts written')
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  try {
    main()
  } catch (err) {
    console.error('[derive] fatal', err)
    process.exit(1)
  }
}
