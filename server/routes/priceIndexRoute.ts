import { fileURLToPath } from 'node:url'
import path from 'node:path'
import type { Request, Response } from 'express'
import type { MatchReport } from '../utils/crossStoreValue.js'
import { dataAsOf, type DerivedEnvelope } from '../utils/derivedEnvelope.js'
import { readDerived, EMPTY_DISPARITIES_ENVELOPE } from './valueRoute.js'
import {
  companyGap,
  companyRollups,
  insideCompanyGap,
  taxMayDiffer,
  taxNoteHtml,
  type Gap,
} from '../utils/companyGaps.js'
import { readRegions, categorySlug } from './compareRoute.js'
import {
  BASE_URL,
  escapeHtml,
  formatUsd,
  storeName,
  type StoreNames,
  NO_STORE_NAMES,
  page,
  datasetJsonLd,
  isRenderableDisparity,
  renderTopCheapest,
  freshnessSentence,
  arePricesStale,
  PRICE_BASIS,
} from '../utils/ssrPage.js'
import { saleNoteHtml, type StoreSale } from '../utils/storeSaleNote.js'
import { AGE_NOTICE } from '../utils/renderShellBody.js'

// WA Cannabis Price Index — the flagship citable asset (price-index-phase-1a).
// One server-rendered page that LEADS with the provable, quotable hook ("the same
// product can cost several times more one store over"), answers the 8 questions the
// AI-citation monitor scores in on-page + FAQPage schema form, and is dated +
// staleness-safe. Reuses the /compare SSR primitives (ssrPage.ts) and reads the
// EXISTING committed derived JSON at request time — no derive-pipeline change, no
// new committed data file (see story-price-index.md "Why this scope").
//
// HONESTY CONTRACT (identical to /compare): publish COMPUTED RELATIONAL FACTS
// (same-product cross-store price ranges), never a store's full menu, no banner
// discount % (Gate 2), no whole-catalog leaderboard / same-product only (Gate 1),
// no potency (Gate 5). Coverage is Washington only — the copy says "the licensed
// Washington dispensaries Gmas List tracks", NEVER "statewide" (PRFAQ crack #1).
//
// LOAD-BEARING: reads only the committed derived JSON via readDerived's fail-soft
// envelope — a missing/malformed artifact degrades to a safe page, never a 500.

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DERIVED_DIR = path.join(__dirname, '../data/derived')
const DISPARITIES_PATH = path.join(DERIVED_DIR, 'disparities.json')

const CANONICAL = `${BASE_URL}/price-index`

// Lead the page with the biggest same-product gaps; cap so the page stays a tight,
// citable summary (the long tail lives on the per-category /compare pages).
const MAX_HOOK_ROWS = 15
// Gaps inside one company come after those, in a section of their own (ADR-140).
const MAX_INSIDE_ROWS = 10

// Single source of truth for the Dataset name/description. The visible <h1> + lede
// and the Dataset JSON-LD are built from these SAME strings so Google's "schema
// text must match on-page text" holds by construction. Copy rule (as in compare/
// aboutRoute): no & < > in these strings, so the verbatim match survives escaping.
export const PRICE_INDEX_NAME = 'Washington cannabis price index'
export const PRICE_INDEX_DESCRIPTION =
  'A daily index of same-product cannabis price gaps across the licensed Washington dispensaries ' +
  'Gmas List tracks. For each product carried by two or more stores, the lowest and highest shelf ' +
  'price and the gap between them. These are computed relational facts, not store menus.'

const META_DESCRIPTION =
  'The same weed product can cost twice as much at another dispensary. See the biggest price gaps between ' +
  'Washington dispensaries, product by product, with the store and the price. An independent information ' +
  'service, not a cannabis seller.'

// ---- FAQ (the GEO element) --------------------------------------------------
// Questions mirror server/scripts/citation-questions.json VERBATIM (the 8 queries
// the AI-citation monitor scores). Kept as a server-side literal (not imported from
// the JSON) so: (1) no tsconfig resolveJsonModule change; (2) the schema-text ==
// on-page-text invariant can never be silently broken by a monitor-question edit —
// if that file changes, update BOTH here and there. HARD copy rule: no & < > in any
// question or answer string, so the verbatim schema<->HTML match survives escaping.
// Answers are honesty-safe: WA-only, never "statewide", no discount %, no potency,
// and no single "best store" verdict (Gate 1 — we surface which stores are most
// often cheapest on like-for-like items, not a crowned winner).
export const PRICE_INDEX_FAQ: { q: string; a: string }[] = [
  {
    q: 'What are the best cannabis deals near Marysville, Washington right now?',
    a:
      'Gmas List tracks daily deals and same-product price gaps at the licensed dispensaries it follows across Washington, including the Marysville and Snohomish County area. Compare the current cross-store prices on this price index to see which nearby store is cheapest on the exact product you want.',
  },
  {
    q: 'Where can I find the cheapest ounce of cannabis flower in Washington state?',
    a:
      'Rather than crown one cheapest ounce, Gmas List compares the same flower product at the same weight across the Washington stores it tracks, so you see the real low and high shelf price for that exact item. The Flower comparisons show where the widest gaps are right now.',
  },
  {
    q: 'How do cannabis prices compare between dispensaries in Bellingham, WA?',
    a:
      'Gmas List computes same-product price differences across the licensed Bellingham-area dispensaries it tracks and shows the lowest and highest shelf price for each item. See the Bellingham area comparison page for the current cross-store gaps.',
  },
  {
    q: 'How can I tell if a Washington dispensary deal is actually a good price and not a fake discount?',
    a:
      'A banner percentage off can be measured against an inflated list price, so Gmas List ignores advertised discounts and instead compares the same product actual shelf price across stores. If one store price is well below the others for the identical item, that is a real gap rather than a marketing claim.',
  },
  {
    q: 'How can I compare cannabis prices for the same product across different Washington dispensaries?',
    a:
      'Gmas List matches identical products at the same weight across the Washington dispensaries it tracks and reports the lowest and highest price for each. This price index leads with the biggest same-product gaps so you can compare like for like.',
  },
  {
    q: 'What cannabis deals are available near Everett, Washington today?',
    a:
      'Gmas List tracks current deals and same-product price gaps at licensed dispensaries in the Everett area and across the rest of Washington it follows. Use this price index and the Everett area page to see which store is cheapest on a specific product today.',
  },
  {
    q: 'Where can I find real cannabis price drops at licensed Washington dispensaries?',
    a:
      'Gmas List flags a real price drop only when a product falls below its own recent typical price at that store, never from an advertised percentage off. That keeps a drop honest instead of a discount off an inflated list price.',
  },
  {
    q: 'What is the best value cannabis dispensary in Snohomish County, Washington?',
    a:
      'Gmas List does not crown a single best dispensary; it shows which of the Washington stores it tracks are most often the cheapest on the same products compared head to head. Check the stores-most-often-cheapest list on this price index for the Snohomish County area and beyond.',
  },
]

// FAQPage JSON-LD built from the SAME array the visible section renders.
function faqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: PRICE_INDEX_FAQ.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  }
}

// Visible "Common questions" section — the SAME Q/A strings the FAQPage schema uses,
// so the schema-text == on-page-text invariant holds (no & < > → escape is identity).
function faqSectionHtml(): string {
  const items = PRICE_INDEX_FAQ.map(
    ({ q, a }) => `        <h3>${escapeHtml(q)}</h3>\n        <p>${escapeHtml(a)}</p>`,
  ).join('\n')
  return `      <h2>Common questions</h2>\n${items}`
}

// The higher price against the lower one, in words that can be checked with the two prices beside
// them: "2.3 times the price" from double up, "73% more" below. (Until ADR-140 the page gave the gap
// as a multiple of the lowest price, so $19 against $45 read as "1.3×".)
function highAgainstLow(spreadPct: number): string {
  return spreadPct >= 1 ? `${(1 + spreadPct).toFixed(1)} times the price` : `${Math.round(spreadPct * 100)}% more`
}

// ---- render (pure over the derived envelopes; exported for tests) -----------

export function renderPriceIndexHtml(
  disparitiesEnv: DerivedEnvelope<MatchReport> = EMPTY_DISPARITIES_ENVELOPE,
  regionLinks: { slug: string; label: string }[] = [],
  names: StoreNames = NO_STORE_NAMES,
  sales: StoreSale[] = [],
): string {
  // Whole-file freshness (readiness #4, corrected by ADR-119): disparities.json has no
  // per-row stale flag, so this is one age check on when its prices were last OBSERVED.
  const asOf = dataAsOf(disparitiesEnv)
  const stale = arePricesStale(asOf)

  // Stamp the Dataset with the hook data source's own date (the disparities
  // artifact). datasetJsonLd omits dateModified on the epoch sentinel.
  const jsonLd = [
    datasetJsonLd({
      id: `${CANONICAL}#dataset`,
      url: CANONICAL,
      name: PRICE_INDEX_NAME,
      description: PRICE_INDEX_DESCRIPTION,
      generatedAt: asOf,
    }),
    faqJsonLd(),
  ]

  // Defensive reads: a parseable-but-shapeless envelope degrades to empty, never a
  // 500. Drop rows missing rendered/reduced fields (isRenderableDisparity) and
  // zero-spread ties (highPrice === lowPrice) — a tie has no cross-store gap to show.
  const allRows = Array.isArray(disparitiesEnv.data?.disparities)
    ? disparitiesEnv.data.disparities
    : []
  const rows = allRows.filter(isRenderableDisparity)
  const widest = (of: (row: (typeof rows)[number]) => Gap | null, max: number): Gap[] =>
    rows
      .map(of)
      .filter((g): g is Gap => g !== null)
      .sort((x, y) => y.spread - x.spread)
      .slice(0, max)
  // Between different companies first, inside one company apart (ADR-140). Ties have no gap to show.
  const hookGaps = widest(companyGap, MAX_HOOK_ROWS)
  const insideGaps = widest(insideCompanyGap, MAX_INSIDE_ROWS)
  const rollups = companyRollups(rows)
  const byCategory = rollups.byCategory.sort((x, y) => y.avgSpreadPct - x.avgSpreadPct)

  let body: string
  if (hookGaps.length === 0) {
    // Never-derived / empty / all-tie artifact — a safe page, still schema-bearing.
    body = `      <h1>${escapeHtml(PRICE_INDEX_NAME)}</h1>
      <p class="lede">${escapeHtml(PRICE_INDEX_DESCRIPTION)}</p>
      <p>No price comparison data is available right now. Please check back later.</p>
${faqSectionHtml()}`
  } else {
    const gapItem = (g: Gap): string => {
      const n = g.row.storesCarrying.length
      // Render both the $ spread and the higher price against the lower (#3/#5). The price
      // comes from the SAME store object we name, so number and store can never disagree.
      return (
        `        <li>${escapeHtml(g.row.displayName)} (${g.row.weightGrams}g): ` +
        `${formatUsd(g.cheapest.price)} at ${escapeHtml(storeName(g.cheapest.dispensaryId, names))} to ` +
        `${formatUsd(g.priciest.price)} at ${escapeHtml(storeName(g.priciest.dispensaryId, names))} — ` +
        `a ${formatUsd(g.spread)} gap, ${highAgainstLow(g.spreadPct)}, across ${n} stores` +
        `${taxMayDiffer(g) ? '. Part of it can be tax, see below' : ''}</li>`
      )
    }
    const hookItems = hookGaps.map(gapItem).join('\n')

    const categoryItems = byCategory
      .map((c) => {
        const pct = Math.round(c.avgSpreadPct * 100)
        // Link each category into its existing /compare long-tail page (funnels crawlers
        // deeper). Use the exported categorySlug (the /compare routing contract) so these
        // links can never drift from the slugs compareCategoryRoute serves (review #3).
        const slug = categorySlug(c.category)
        const link = slug
          ? `<a href="/compare/${slug}">${escapeHtml(c.category)}</a>`
          : escapeHtml(c.category)
        return (
          `        <li>${link} prices vary about ${pct}% store to store on average, ` +
          `across ${c.count} same-product comparisons between different companies at ${c.storeCount} stores</li>`
        )
      })
      .join('\n')

    const topCheapest = renderTopCheapest(rollups.byStore, names)

    // Only the current-listing count may be quoted (ADR-126); without it, say nothing.
    const current = disparitiesEnv.data?.current

    // Lead the prose with the biggest price against price, not the top row: the list ranks by $,
    // and the biggest $ gap is often between two high prices.
    // A gap that can be partly tax is never the headline, unless there is no other.
    const sure = hookGaps.filter((g) => !taxMayDiffer(g))
    const topByMultiple = (sure.length > 0 ? sure : hookGaps).reduce((hi, g) =>
      g.spreadPct > hi.spreadPct ? g : hi,
    )
    const hookLede =
      `${stale ? 'When Gmas List last checked, the same product could' : 'Right now the same product can'} ` +
      `cost far more at one company's store than at another's. The biggest difference Gmas List ${stale ? 'saw' : 'sees'}: ` +
      `${escapeHtml(topByMultiple.row.displayName)} ${stale ? 'cost' : 'costs'} ${formatUsd(topByMultiple.cheapest.price)} at ` +
      `${escapeHtml(storeName(topByMultiple.cheapest.dispensaryId, names))} and ${formatUsd(topByMultiple.priciest.price)} at ` +
      `${escapeHtml(storeName(topByMultiple.priciest.dispensaryId, names))}, ${highAgainstLow(topByMultiple.spreadPct)}.`

    // Category-list section is optional (present only when rollups have categories).
    const categorySection =
      categoryItems.length > 0
        ? `

      <h2>How much prices vary by category</h2>
      <ul>
${categoryItems}
      </ul>`
        : ''

    const insideSection =
      insideGaps.length > 0
        ? `

      <h2>Price gaps between two stores of the same company</h2>
      <p>The same product at two stores with one name and one website. The other store of the chain can be the cheaper one.</p>
      <ul>
${insideGaps.map(gapItem).join('\n')}
      </ul>`
        : ''

    const cheapestSection =
      topCheapest.length > 0
        ? `

      <h2>Stores most often cheapest</h2>
      <p>Against stores of other companies, on the same products.</p>
      <ul>
${topCheapest}
      </ul>`
        : ''

    // Region funnel: link the flagship into the existing geo /compare/<region> hubs
    // (readRegions() at request time; [] in tests / on read failure → the /compare
    // hub link alone still funnels crawlers into the long tail).
    const regionItems = regionLinks
      .filter((r) => r.slug.length > 0)
      .map(
        (r) =>
          `        <li><a href="/compare/${escapeHtml(r.slug)}">Cannabis prices in the ${escapeHtml(r.label)} area</a></li>`,
      )
      .join('\n')
    const regionSection =
      regionItems.length > 0
        ? `

      <h2>Compare by area</h2>
      <ul>
${regionItems}
      </ul>`
        : ''

    body = `      <h1>${escapeHtml(PRICE_INDEX_NAME)}</h1>
      <p class="lede">${escapeHtml(PRICE_INDEX_DESCRIPTION)}</p>
      <p>${hookLede}</p>${saleNoteHtml(sales, rollups.byStore.map((s) => s.dispensaryId), asOf)}

      <h2>Biggest same-product price gaps between different companies ${stale ? 'when last checked' : 'right now'}</h2>
      <ul>
${hookItems}
      </ul>${insideSection}${taxNoteHtml(rows.flatMap((d) => d.storesCarrying.map((s) => s.dispensaryId)), names)}${categorySection}${cheapestSection}${regionSection}

      <p><a href="/compare">See all cross-store price comparisons</a>.</p>

${faqSectionHtml()}

      <p>${escapeHtml(AGE_NOTICE)}</p>

      <p class="accounting">Based on ${rollups.between} same-product comparisons between different companies and ${rollups.inside} between stores of one company, across ${rollups.storeCount} licensed Washington stores${current ? `, drawn from ${current.records} current product listings` : ''}. A product is compared only when two or more stores carry the same item at the same weight; prices ${PRICE_BASIS}.${freshnessSentence(asOf, stale)} Verify in store.</p>`
  }

  return page({
    // what a searcher reads, in their words; the Dataset keeps its own name and description
    title: 'Weed prices compared between Washington dispensaries | Gmas List',
    description: META_DESCRIPTION,
    canonical: CANONICAL,
    jsonLd,
    bodyHtml: body,
  })
}

// ---- route handler ----------------------------------------------------------

// GET /price-index — the flagship citable asset. Reads the committed derived JSON
// at request time (mirror compareIndexRoute); fail-soft to a safe page.
export function priceIndexRoute(_req: Request, res: Response) {
  const disparities = readDerived<MatchReport>(DISPARITIES_PATH, EMPTY_DISPARITIES_ENVELOPE)
  // Region hubs for the "Compare by area" funnel. readRegions() is itself fail-soft
  // (returns [] regions on any read failure) — the same direct call compareSegmentRoute
  // makes, so no extra try/catch is warranted here (review #10).
  const { regions, nameById, sales } = readRegions()
  const regionLinks = regions.map((r) => ({ slug: r.slug, label: r.label }))
  res.set('Cache-Control', 'public, max-age=3600')
  res.type('html').send(renderPriceIndexHtml(disparities, regionLinks, nameById, sales))
}
