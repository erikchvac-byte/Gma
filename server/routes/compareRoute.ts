import { fileURLToPath } from 'node:url'
import path from 'node:path'
import type { Request, Response } from 'express'
import type { MatchReport } from '../utils/crossStoreValue.js'
import type { Disparity } from '../types/index.js'
import type { DisparityRollupsReport } from '../utils/disparityRollups.js'
import { dataAsOf, type DerivedEnvelope } from '../utils/derivedEnvelope.js'
import type { RegionalFloor } from '../utils/regionalPriceFloor.js'
import {
  readDerived,
  readRegionalPriceFloor,
  EMPTY_DISPARITIES_ENVELOPE,
  EMPTY_DISPARITY_ROLLUPS_ENVELOPE,
} from './valueRoute.js'
// Shared SSR primitives (extracted in price-index-phase-1a).
import {
  BASE_URL,
  ORG_ID,
  escapeHtml,
  storeLink,
  type StoreNames,
  NO_STORE_NAMES,
  formatUsd,
  page,
  EPOCH_GENERATED_AT,
  datasetJsonLd,
  isRenderableDisparity,
  renderTopCheapest,
  freshnessSentence,
  arePricesStale,
  PRICE_BASIS,
} from '../utils/ssrPage.js'
import {
  companyGap,
  companyRollups,
  insideCompanyGap,
  isBetweenCompanies,
  taxMayDiffer,
  taxNoteHtml,
  type Gap,
} from '../utils/companyGaps.js'
import { salesMissingFromPrices, saleNoteHtml, type StoreSale } from '../utils/storeSaleNote.js'
import { buildApiData } from '../utils/buildApiData.js'
import { countyPath, storesIn } from '../utils/countyStores.js'
import { loadStoreDirectory } from '../utils/storeDirectory.js'
import {
  buildRegions,
  findRegion,
  floorsForCategory,
  parseCity,
  slugify,
  type Region,
} from '../utils/regionModel.js'
import { AGE_NOTICE } from '../utils/renderShellBody.js'
import { areaCodeKeywords, areaCodeNicknameSentence } from '../utils/areaCodes.js'

// Public SEO / AI-search comparison surface (derivation-3.1, epic-derivation-3).
// Server-rendered pages that expose the SHIPPED Epic 1 cross-store price-disparity
// facts as extractable HTML + Dataset JSON-LD, so non-JS crawlers (GPTBot,
// Claude-SearchBot, PerplexityBot) and Google can find and cite gmaslist.com.
// Mirrors the /about SSR pattern (ADR-078). The legal gate is CLOSED (ADR-066).
//
// HONESTY CONTRACT (hard): publish COMPUTED RELATIONAL FACTS (same-product
// cross-store price ranges), never a store's full menu. No banner discount %
// (Gate 2), no whole-catalog leaderboard / same-product only (Gate 1), no potency
// (Gate 5). areaServed is Washington only (WAC 314-55-155).
//
// LOAD-BEARING: reads only the committed derived JSON via readDerived's fail-soft
// envelope — a missing/malformed artifact degrades to a safe page, never a 500,
// never a read of raw product data or the home DB.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DERIVED_DIR = path.join(__dirname, '../data/derived')
const DISPARITIES_PATH = path.join(DERIVED_DIR, 'disparities.json')
const DISPARITY_ROLLUPS_PATH = path.join(DERIVED_DIR, 'disparity-rollups.json')

// Bound category pages as the longitudinal dataset grows (NFR2). Rows are sorted
// by spread desc, so the cap keeps the largest real price gaps and trims the
// least-interesting (zero-spread) tail; a note discloses the truncation.
const MAX_CATEGORY_ROWS = 100
// Gaps inside one company get a short list of their own under the others (ADR-140).
const MAX_INSIDE_CATEGORY_ROWS = 25

// The 21+ words, under every comparison page, as on /price-index and the store pages (ADR-141).
const AGE_LINE = `\n      <p>${escapeHtml(AGE_NOTICE)}</p>`

// Single source of truth for the index dataset. The visible <h1>/intro text and
// the Dataset JSON-LD are built from these SAME strings so Google's "schema text
// must match on-page text" holds by construction. Copy rule (as in aboutRoute):
// no & < > in these strings, so the verbatim schema<->HTML match survives escaping.
export const INDEX_DATASET_NAME = 'Washington cannabis cross-store price comparisons'
export const INDEX_DATASET_DESCRIPTION =
  'Same-product price comparisons across licensed Washington cannabis retailers. For each ' +
  'product carried by two or more stores, the lowest and highest shelf price across those ' +
  'stores. These are computed relational facts, not store menus.'

// Category-name → URL slug. Stays in compareRoute (not a generic SSR primitive; it
// is the /compare category-page routing contract, imported by sitemapRoute).
export function categorySlug(category: string): string {
  return category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// ---- render functions (pure over the derived envelopes; exported for tests) ----

export function renderIndexHtml(
  rollupsEnv: DerivedEnvelope<DisparityRollupsReport>,
  disparitiesEnv: DerivedEnvelope<MatchReport> = EMPTY_DISPARITIES_ENVELOPE,
  names: StoreNames = NO_STORE_NAMES,
  sales: StoreSale[] = [],
  regions: Region[] = [],
): string {
  const canonical = `${BASE_URL}/compare`
  const asOf = dataAsOf(rollupsEnv)
  const jsonLd = datasetJsonLd({
    id: `${canonical}#dataset`,
    url: canonical,
    name: INDEX_DATASET_NAME,
    description: INDEX_DATASET_DESCRIPTION,
    generatedAt: asOf,
  })

  // Defensive reads: a parseable-but-shapeless envelope degrades to empty, never a 500.
  // Also drop rows missing the string/numeric fields they're rendered/sorted through
  // (category → categorySlug/escapeHtml, dispensaryId → storeName, counts → sort/text).
  const byCategory = (Array.isArray(rollupsEnv.data?.byCategory) ? rollupsEnv.data.byCategory : [])
    .filter(
      (c) =>
        !!c &&
        typeof c.category === 'string' &&
        Number.isFinite(c.disparityCount) &&
        Number.isFinite(c.distinctStoresInvolved),
    )
  const byStore = (Array.isArray(rollupsEnv.data?.byStore) ? rollupsEnv.data.byStore : []).filter(
    (s) =>
      !!s &&
      typeof s.dispensaryId === 'string' &&
      Number.isFinite(s.timesCheapest) &&
      Number.isFinite(s.disparityCount),
  )
  const totalDisparities =
    typeof rollupsEnv.data?.totalDisparities === 'number' ? rollupsEnv.data.totalDisparities : 0

  let body: string
  if (totalDisparities === 0 || byCategory.length === 0) {
    body = `      <h1>${escapeHtml(INDEX_DATASET_NAME)}</h1>
      <p class="lede">${escapeHtml(INDEX_DATASET_DESCRIPTION)}</p>
      <p>No comparison data is available right now. Please check back later.</p>`
  } else {
    const categoryList = byCategory
      .slice()
      .sort((a, b) => b.disparityCount - a.disparityCount)
      .map(
        (c) =>
          `        <li><a href="/compare/${categorySlug(c.category)}">${escapeHtml(c.category)}</a> — ` +
          `${c.disparityCount} same-product comparisons across ${c.distinctStoresInvolved} stores</li>`,
      )
      .join('\n')

    // Honest "which stores are most often the cheapest" fact (byStore.timesCheapest).
    // Counted against other companies (ADR-140), as on /price-index.
    const topCheapest = renderTopCheapest(
      companyRollups(Array.isArray(disparitiesEnv.data?.disparities) ? disparitiesEnv.data.disparities : []).byStore,
      names,
    )

    const cheapestSection =
      topCheapest.length > 0
        ? `

      <h2>Stores most often cheapest</h2>
      <p>Against stores of other companies, on the same products.</p>
      <ul>
${topCheapest}
      </ul>`
        : ''

    // The area pages, from the same readRegions() that serves them, and the price index (ADR-141).
    const areaItems = regions
      .map(
        (r) =>
          `        <li><a href="/compare/${r.slug}">Weed prices in the ${escapeHtml(r.label)} area</a> — ` +
          `the lowest price on each product at ${r.storeCount} stores</li>`,
      )
      .join('\n')
    const areaSection =
      areaItems.length > 0
        ? `

      <h2>Compare by area</h2>
      <ul>
${areaItems}
      </ul>`
        : ''

    const storeCount =
      (rollupsEnv.coverage as { storeCount?: number } | undefined)?.storeCount ?? byStore.length

    // Real exclusion counts (Inspectability, AC3) — sourced from the disparities
    // envelope's own accounting, not described qualitatively.
    // Only the current-listing counts may be quoted (ADR-126); without them, say nothing.
    const current = disparitiesEnv.data?.current
    const excluded = current
      ? ` Excluded from comparison: ${current.nonComparableCategoryCount} non-comparable (no product weight to compare), ${current.excludedFlagCount} flagged by data quality, ${current.unmatchedCount} unmatched.`
      : ''

    body = `      <h1>${escapeHtml(INDEX_DATASET_NAME)}</h1>
      <p class="lede">${escapeHtml(INDEX_DATASET_DESCRIPTION)}</p>${saleNoteHtml(sales, byStore.map((s) => s.dispensaryId), asOf)}

      <h2>Compare by category</h2>
      <ul>
${categoryList}
      </ul>${areaSection}

      <h2>Biggest price gaps</h2>
      <p>The <a href="/price-index">Washington cannabis price index</a> starts with the products whose price differs most between companies.</p>${cheapestSection}

      <p class="accounting">Based on ${totalDisparities} same-product comparisons across ${storeCount} licensed Washington stores${current ? `, drawn from ${current.records} current product listings` : ''}. A product is compared only when two or more stores carry the same item at the same weight.${excluded}${freshnessSentence(asOf, arePricesStale(asOf))}</p>`
  }

  return page({
    title: `Compare cannabis prices across Washington stores | Gmas List`,
    description: INDEX_DATASET_DESCRIPTION,
    canonical,
    jsonLd,
    bodyHtml: body + AGE_LINE,
  })
}

interface RankedRow {
  row: Disparity
  gap: Gap | null
}

function widestFirst(rows: Disparity[], gapOf: (row: Disparity) => Gap | null): RankedRow[] {
  return rows
    .map((row) => ({ row, gap: gapOf(row) }))
    .sort((a, b) => (b.gap?.spread ?? 0) - (a.gap?.spread ?? 0))
}

export function renderCategoryHtml(
  category: string,
  disparitiesEnv: DerivedEnvelope<MatchReport>,
  names: StoreNames = NO_STORE_NAMES,
  sales: StoreSale[] = [],
): string {
  const slug = categorySlug(category)
  const canonical = `${BASE_URL}/compare/${slug}`
  const label = category
  const name = `${label} price comparisons across Washington cannabis retailers`
  const description =
    `Same-product ${label.toLowerCase()} price comparisons across licensed Washington retailers. ` +
    `The lowest and highest shelf price for each item carried by two or more stores.`

  const asOf = dataAsOf(disparitiesEnv)
  const jsonLd = datasetJsonLd({
    id: `${canonical}#dataset`,
    url: canonical,
    name,
    description,
    generatedAt: asOf,
  })

  // Defensive: a parseable-but-shapeless envelope must not throw (never a 500).
  // Drop rows missing the fields we render/reduce through (isRenderableDisparity)
  // so one broken row is skipped, not a 500; the count below reflects renderable rows.
  const all = Array.isArray(disparitiesEnv.data?.disparities) ? disparitiesEnv.data.disparities : []
  // Between different companies first, inside one company after them (ADR-140).
  const inCategory = all.filter((d) => d.category === category && isRenderableDisparity(d))
  const between = widestFirst(inCategory.filter(isBetweenCompanies), companyGap)
  const inside = widestFirst(inCategory.filter((d) => !isBetweenCompanies(d)), insideCompanyGap)
  const rows = [...between, ...inside]
  const shownBetween = between.slice(0, MAX_CATEGORY_ROWS)
  const shownInside = inside.slice(0, MAX_INSIDE_CATEGORY_ROWS)
  const shownCount = shownBetween.length + shownInside.length

  let body: string
  if (rows.length === 0) {
    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>
      <p>No comparisons are available in this category right now.</p>`
  } else {
    const item = ({ row, gap }: RankedRow): string => {
      const n = row.storesCarrying.length
      const label = `${escapeHtml(row.displayName)} (${row.weightGrams}g)`
      // No gap = every store at one price → state it plainly rather than naming a single
      // store as both cheapest and priciest.
      if (!gap) return `        <li>${label}: ${formatUsd(row.lowPrice)} at all ${n} stores</li>`
      return (
        `        <li>${label}: ` +
        `${formatUsd(gap.cheapest.price)} at ${storeLink(gap.cheapest.dispensaryId, names)} to ` +
        `${formatUsd(gap.priciest.price)} at ${storeLink(gap.priciest.dispensaryId, names)} across ${n} stores` +
        `${taxMayDiffer(gap) ? '. Part of it can be tax, see below' : ''}</li>`
      )
    }
    const section = (heading: string, list: RankedRow[]): string =>
      list.length === 0
        ? ''
        : `
      <h2>${heading}</h2>
      <ul>
${list.map(item).join('\n')}
      </ul>`

    const capNote =
      rows.length > shownCount ? ` Showing ${shownCount} of ${rows.length}, gaps between companies first.` : ''

    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>${saleNoteHtml(sales, rows.flatMap((r) => r.row.storesCarrying.map((s) => s.dispensaryId)), asOf)}${section('Between different companies', shownBetween)}${section('Between stores of the same company', shownInside)}${taxNoteHtml([...shownBetween, ...shownInside].flatMap((r) => r.row.storesCarrying.map((s) => s.dispensaryId)), names)}
      <p class="accounting">${rows.length} same-product comparisons.${capNote} Each row is the same product at the same weight sold at two or more stores; prices ${PRICE_BASIS}.${freshnessSentence(asOf, arePricesStale(asOf))} Verify in store.</p>`
  }

  return page({
    title: `${label} price comparison across Washington cannabis stores | Gmas List`,
    description,
    canonical,
    jsonLd,
    bodyHtml: body + AGE_LINE,
  })
}

// 404 body for an unknown category slug — minimal, non-indexable content so
// crawlers never mint thin pages for arbitrary slugs.
function notFoundHtml(): string {
  return page({
    title: 'Comparison not found | Gmas List',
    description: 'This price comparison category was not found.',
    canonical: `${BASE_URL}/compare`,
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Comparison not found' },
    bodyHtml: `      <h1>Comparison not found</h1>
      <p>That category is not available. <a href="/compare">See all price comparisons.</a></p>`,
  })
}

// ==== geo-scoped citable pages (ADR-107) ==================================
// /compare/<region> and /compare/<category>/<region> answer long-tail geo queries
// ("cheapest concentrate deals Bellingham WA today") from the already-derived
// regional-price-floor fact. Same SSR/fail-soft posture as the category pages.

// At most this many floor rows on one region-category page — cheapest first, so the
// cap keeps the lowest observed prices (the answer to "cheapest") and trims the tail.
const MAX_REGION_CATEGORY_ROWS = 100

// Read the derived regional floors + join store cities/names from data.json, then
// project into named regions. One source for the dispatcher, the geo pages, AND the
// sitemap, so an index link and a sitemap entry can never disagree (sitemap discipline).
// Fail-soft throughout: an unreadable data.json degrades to empty cityById (regions
// with no nameable city drop out), never a throw.
export function readRegions(): {
  regions: Region[]
  generatedAt: string
  nameById: Map<string, string>
  // whole-store sales on right now that the collected prices leave out (ADR-126)
  sales: StoreSale[]
} {
  const env = readRegionalPriceFloor()
  const cityById = new Map<string, string | null>()
  const nameById = new Map<string, string>()
  const statusById = new Map<string, string>()
  let sales: StoreSale[] = []
  try {
    const { dispensaries } = buildApiData()
    sales = salesMissingFromPrices(
      dispensaries,
      readDerived<MatchReport>(DISPARITIES_PATH, EMPTY_DISPARITIES_ENVELOPE).data?.salePricedShare,
    )
    for (const d of dispensaries) {
      cityById.set(d.id, parseCity(d.address))
      if (typeof d.name === 'string' && d.name.length > 0) nameById.set(d.id, d.name)
      if (typeof d.status === 'string') statusById.set(d.id, d.status)
    }
  } catch {
    // no city/name/status join available → buildRegions drops un-nameable clusters → []
  }
  return {
    regions: buildRegions(env.data, cityById, statusById),
    // when the prices were last observed (ADR-119), not when the floors were computed
    generatedAt: dataAsOf(env),
    nameById,
    sales,
  }
}

// Human list: "A, B and C".
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function regionDatasetJsonLd(opts: {
  id: string
  url: string
  name: string
  description: string
  label: string
  regionSlug: string
  generatedAt: string
}) {
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    '@id': opts.id,
    url: opts.url,
    name: opts.name,
    description: opts.description,
    isAccessibleForFree: true,
    creator: { '@type': 'Organization', '@id': ORG_ID, name: 'Gmas List', url: `${BASE_URL}/` },
    // A Place (the metro area) WITHIN Washington — honest about the local scope
    // while keeping the WA-only areaServed invariant (WAC 314-55-155).
    spatialCoverage: {
      '@type': 'Place',
      name: `${opts.label}, Washington`,
      containedInPlace: { '@type': 'State', name: 'Washington' },
    },
    variableMeasured: ['Lowest observed shelf price'],
    // Area-code handles ("425", "the 425") are appended as colloquial locality KEYWORDS
    // only — never as areaServed/telephone (an NPA is a phone prefix, not a service area).
    keywords: [
      'cannabis price comparison',
      opts.label,
      'Washington',
      'cheapest cannabis deals',
      ...areaCodeKeywords(opts.regionSlug),
    ],
  }
  if (opts.generatedAt && opts.generatedAt !== EPOCH_GENERATED_AT) {
    ld.dateModified = opts.generatedAt
  }
  return ld
}

// How many of an area's products can be compared inside the area. Every product here is sold at
// two or more WASHINGTON stores, which need not be in this area (ADR-126).
function areaOverlapSentence(floors: RegionalFloor[], region: Region): string {
  const total = floors.length
  const inArea = floors.filter((f) => f.storeCountInCluster >= 2).length
  const label = escapeHtml(region.label)
  if (inArea === total) {
    return `Each of these ${total} products is sold at two or more ${label}-area stores.`
  }
  if (inArea === 0) {
    return (
      `None of these ${total} products is sold at two or more ${label}-area stores. ` +
      `Each is at one store here, and is compared with stores elsewhere in Washington.`
    )
  }
  return (
    `${inArea} of these ${total} products ${inArea === 1 ? 'is' : 'are'} sold at two or more ` +
    `${label}-area stores. The rest are at one store here, and are compared with stores ` +
    `elsewhere in Washington.`
  )
}

// The prices cover only the stores whose menus can be read. This says how many legal stores there are,
// and links to all of them (ADR-139).
function allStoresHtml(region: Region): string {
  try {
    const directory = loadStoreDirectory()
    const members = new Set(region.memberDispensaryIds)
    const counties = directory.counties.filter((county) =>
      storesIn(directory, county).some((s) => members.has(s.id)),
    )
    return counties
      .map(
        (county) =>
          `\n      <p>These are not all the stores: <a href="${countyPath(county)}">see all ` +
          `${storesIn(directory, county).length} legal weed stores in ${escapeHtml(county)} County</a>, ` +
          `with address and hours.</p>`,
      )
      .join('')
  } catch {
    return '' // no store list → no sentence about it
  }
}

// GET /compare/<region> — region landing: coverage + links to each category page.
export function renderRegionIndexHtml(
  region: Region,
  generatedAt: string,
  sales: StoreSale[] = [],
): string {
  const canonical = `${BASE_URL}/compare/${region.slug}`
  const name = `Cheapest cannabis prices in the ${region.label}, WA area`
  const description =
    `The lowest shelf price on each weed product at the ${region.storeCount} dispensaries in the ` +
    `${region.label}, Washington area whose menus Gmas List can read. Compare the same product ` +
    `between stores and decide whether it is worth the drive.`

  const jsonLd = regionDatasetJsonLd({
    id: `${canonical}#dataset`,
    url: canonical,
    name,
    description,
    label: region.label,
    regionSlug: region.slug,
    generatedAt,
  })

  const coverage =
    region.cities.length > 0
      ? `Covers ${joinNames(region.cities.map(escapeHtml))}.`
      : ''
  // Colloquial area-code handle ("locals call it the 360") — a visible, crawlable token so
  // this page answers "…in the 360" phrasing. '' when the region has no mapped NPA.
  const nickname = escapeHtml(areaCodeNicknameSentence(region.slug, region.label))

  let body: string
  if (region.categories.length === 0) {
    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>
      <p>No comparison data is available for this area right now. Please check back later.</p>`
  } else {
    const catList = region.categories
      .map(
        (c) =>
          `        <li><a href="/compare/${c.slug}/${region.slug}">Cheapest ${escapeHtml(c.category)} in ${escapeHtml(region.label)}</a> — ` +
          `${c.floorCount} product${c.floorCount === 1 ? '' : 's'}</li>`,
      )
      .join('\n')

    // If every floor in the region is currently stale (all member stores dark), the
    // whole landing is last-known data (ADR-111) — caveat it rather than imply freshness.
    // The same caveat applies when the prices themselves are old (ADR-119).
    const allStale =
      arePricesStale(generatedAt) || (region.floors.length > 0 && region.floors.every((f) => f.stale))
    // Shared honesty-freshness sentence (ADR-111); allStale is this surface's verdict.
    const asOfSentence = freshnessSentence(generatedAt, allStale)
    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>
      <p>${areaOverlapSentence(region.floors, region)}</p>${saleNoteHtml(sales, region.memberDispensaryIds, generatedAt)}${allStoresHtml(region)}

      <h2>Compare by category</h2>
      <ul>
${catList}
      </ul>

      <p class="accounting">${coverage}${nickname ? ` ${nickname}` : ''} Based on the lowest observed shelf price at ${region.storeCount} licensed ${escapeHtml(region.label)}-area stores for each product that at least two Washington stores carry.${asOfSentence} Prices ${PRICE_BASIS}, and can change without notice. Verify in store.</p>`
  }

  return page({
    title: `Weed deals in ${region.label}, WA: lowest price by product | Gmas List`,
    description,
    canonical,
    jsonLd,
    bodyHtml: body + AGE_LINE,
  })
}

// GET /compare/<category>/<region> — the canonical long-tail answer page: this
// area's lowest observed price on each product in one category, cheapest first.
export function renderRegionCategoryHtml(
  region: Region,
  category: string,
  generatedAt: string,
  nameById: Map<string, string>,
  sales: StoreSale[] = [],
): string {
  const catSlug = slugify(category)
  const canonical = `${BASE_URL}/compare/${catSlug}/${region.slug}`
  const name = `Cheapest ${category} in the ${region.label}, WA area`
  // HONESTY: frame as the lowest price on EACH product, never "the cheapest
  // <category> is $X" (that would be a Gate-1 category leaderboard). Each row is a
  // same-product min.
  const description =
    `The lowest observed shelf price in the ${region.label}, Washington area on each ` +
    `${category.toLowerCase()} product that can be compared between licensed Washington retailers. ` +
    `Same-product prices only, ` +
    `not a category ranking — decide which deal is worth the drive.`

  const jsonLd = regionDatasetJsonLd({
    id: `${canonical}#dataset`,
    url: canonical,
    name,
    description,
    label: region.label,
    regionSlug: region.slug,
    generatedAt,
  })

  const nickname = escapeHtml(areaCodeNicknameSentence(region.slug, region.label))
  const all = floorsForCategory(region, category)
  const shown = all.slice(0, MAX_REGION_CATEGORY_ROWS)

  let body: string
  if (all.length === 0) {
    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>
      <p>No ${escapeHtml(category.toLowerCase())} comparisons are available in this area right now.</p>`
  } else {
    const items = shown
      .map((f: RegionalFloor) => {
        const stores = joinNames(f.floorDispensaryIds.map((id) => storeLink(id, nameById)))
        // A row whose every tied store has a stale/failed extraction is a last-known
        // price (ADR-111): keep it (URL durability) but never present it as currently
        // verified — mark it so no stale low reads as a fresh low (honesty inheritance).
        const staleMark = f.stale ? ' — freshness unverified' : ''
        return `        <li>${escapeHtml(f.displayName)} (${f.weightGrams}g) — ${formatUsd(f.floorPrice)} at ${stores}${staleMark}</li>`
      })
      .join('\n')

    const capNote =
      all.length > shown.length ? ` Showing the ${shown.length} lowest-priced of ${all.length}.` : ''
    // When EVERY shown row is stale the whole page is last-known data — say so at the
    // page level (Ruling A(b)); a mixed page keeps the normal "observed as of" line and
    // relies on the per-row marker above. Epoch (never-derived) → no date to print.
    const allStale = arePricesStale(generatedAt) || shown.every((f) => f.stale)
    // Shared honesty-freshness sentence (ADR-111); allStale is this surface's verdict.
    const asOfSentence = freshnessSentence(generatedAt, allStale)
    const coverage =
      region.cities.length > 0 ? ` Covers ${joinNames(region.cities.map(escapeHtml))}.` : ''

    body = `      <h1>${escapeHtml(name)}</h1>
      <p class="lede">${escapeHtml(description)}</p>
      <p>${areaOverlapSentence(all, region)}</p>${saleNoteHtml(sales, region.memberDispensaryIds, generatedAt)}
      <ul>
${items}
      </ul>
      <p><a href="/compare/${region.slug}">All weed prices in the ${escapeHtml(region.label)} area</a></p>
      <p class="accounting">${all.length} ${escapeHtml(category.toLowerCase())} product${all.length === 1 ? '' : 's'} from ${region.storeCount} licensed ${escapeHtml(region.label)}-area stores.${coverage}${nickname ? ` ${nickname}` : ''}${capNote} Each row is the lowest observed shelf price for that exact product and weight among the area stores that carry it — a per-product low, not a category ranking. Prices ${PRICE_BASIS}.${asOfSentence} Verify in store.</p>`
  }

  return page({
    title: `Cheapest ${category} in ${region.label}, WA | Gmas List`,
    description,
    canonical,
    jsonLd,
    bodyHtml: body + AGE_LINE,
  })
}

// ---- route handlers ----

// GET /compare — index over all cross-store price-disparity categories.
export function compareIndexRoute(_req: Request, res: Response) {
  const rollups = readDerived<DisparityRollupsReport>(
    DISPARITY_ROLLUPS_PATH,
    EMPTY_DISPARITY_ROLLUPS_ENVELOPE,
  )
  const disparities = readDerived<MatchReport>(DISPARITIES_PATH, EMPTY_DISPARITIES_ENVELOPE)
  const { regions, nameById, sales } = readRegions()
  res.set('Cache-Control', 'public, max-age=3600')
  res.type('html').send(renderIndexHtml(rollups, disparities, nameById, sales, regions))
}

// GET /compare/:category — per-category same-product cross-store comparisons.
export function compareCategoryRoute(req: Request, res: Response) {
  const slug = String(req.params.category ?? '').toLowerCase()
  // Validate against the SAME category source the index links from (rollups
  // byCategory), so an index link can never point at a slug this route 404s.
  const rollups = readDerived<DisparityRollupsReport>(
    DISPARITY_ROLLUPS_PATH,
    EMPTY_DISPARITY_ROLLUPS_ENVELOPE,
  )
  const categories = (Array.isArray(rollups.data?.byCategory) ? rollups.data.byCategory : []).map(
    (c) => c.category,
  )
  const match = categories.find((c) => categorySlug(c) === slug)

  if (!match) {
    // Short cache: a slug invalid now may become valid when a fresh artifact lands.
    res.status(404).set('Cache-Control', 'public, max-age=60').type('html').send(notFoundHtml())
    return
  }

  const disparities = readDerived<MatchReport>(DISPARITIES_PATH, EMPTY_DISPARITIES_ENVELOPE)
  const { nameById, sales } = readRegions()
  res.set('Cache-Control', 'public, max-age=3600')
  res.type('html').send(renderCategoryHtml(match, disparities, nameById, sales))
}

// GET /compare/:category — single-segment dispatcher. The one path segment is
// EITHER a geo region (bellingham) OR a price-disparity category (concentrate);
// the two slug sets are disjoint. A region slug renders the region landing page,
// anything else falls through to the existing category behavior (which 404s an
// unknown slug). Registered in place of compareCategoryRoute so both live at one
// route pattern.
export function compareSegmentRoute(req: Request, res: Response) {
  const slug = String(req.params.category ?? '').toLowerCase()
  const { regions, generatedAt, sales } = readRegions()
  const region = findRegion(regions, slug)
  if (region) {
    res.set('Cache-Control', 'public, max-age=3600')
    res.type('html').send(renderRegionIndexHtml(region, generatedAt, sales))
    return
  }
  compareCategoryRoute(req, res)
}

// GET /compare/:category/:region — this area's cheapest same-product prices in one
// category. Both segments are validated against readRegions() (the SAME source the
// region index links from), so an index link can never point at a slug this 404s.
export function compareCategoryRegionRoute(req: Request, res: Response) {
  const regionSlug = String(req.params.region ?? '').toLowerCase()
  const catSlug = String(req.params.category ?? '').toLowerCase()
  const { regions, generatedAt, nameById, sales } = readRegions()

  const region = findRegion(regions, regionSlug)
  const category = region?.categories.find((c) => c.slug === catSlug)?.category

  if (!region || !category) {
    // Short cache: a slug invalid now may become valid when a fresh artifact lands.
    res.status(404).set('Cache-Control', 'public, max-age=60').type('html').send(notFoundHtml())
    return
  }

  res.set('Cache-Control', 'public, max-age=3600')
  res.type('html').send(renderRegionCategoryHtml(region, category, generatedAt, nameById, sales))
}
