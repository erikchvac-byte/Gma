import type { Request, Response } from 'express'
import type { Dispensary } from '../../client/src/types/index.js'
import type { PriceVsOwnMedianRow } from '../utils/priceVsOwnMedian.js'
import { buildApiData } from '../utils/buildApiData.js'
import { readPriceVsOwnMedian } from './valueRoute.js'
import { readRegions } from './compareRoute.js'
import { parseCity, regionForStore, type Region } from '../utils/regionModel.js'
import { AGE_NOTICE } from '../utils/renderShellBody.js'
import { positioningDisclaimerHtml } from '../utils/positioningDisclaimer.js'
import { areDealsExpired } from '../utils/dealExpiry.js'
import { GA_HEAD_SNIPPET } from './gaSnippet.js'
import { socialMetaTags } from '../utils/socialMeta.js'
import { isTakenDown } from '../utils/takenDownStores.js'
import { countyPath, storesIn } from '../utils/countyStores.js'
import { loadStoreDirectory, type DirectoryStore, type StoreDirectory } from '../utils/storeDirectory.js'
import { areHoursCurrent } from '../utils/shortCards.js'
import { hoursLines, openingHoursJsonLd, openStatusChanges, type Hours } from '../utils/storeHours.js'
import { storePageScript } from '../utils/storePageScript.js'

// Per-store SEO / AI-search pages (SEO plan Phase 1a / CAP-3 + CAP-4). One stable,
// crawlable URL per licensed WA retailer — /store/<id> — server-rendered from the
// SAME buildApiData() payload the homepage/feed use, so non-JS crawlers (GPTBot,
// Claude-SearchBot, PerplexityBot) and Google get a focused page for queries like
// "Kush21 Everett deals" or "dispensary deals Everett WA", plus LocalBusiness
// JSON-LD (name/address/geo) that powers local entity understanding. Mirrors the
// /about (ADR-078) and /compare (ADR-079) SSR pattern; registered before the SPA
// fallback so crawlers get real HTML, not the empty React shell.
//
// HONESTY / COMPLIANCE:
// - LocalBusiness only — NEVER Product/Offer/AggregateOffer schema. Those imply a
//   seller/advertiser (WAC 314-55-155); we describe the store as a place that
//   exists, not a menu of priced offers. (Erik, 2026-07-24.)
// - Distance is user-relative (no fixed number for a crawler with no location), so
//   it is deliberately OMITTED from this page. (Erik, 2026-07-24.)
// - Deals shown are the CURRENT active set (buildApiData already filtered them).
//   No fabricated validity dates — "active today" framing only; deals churn hourly.
// - geo is emitted only when lat/lng are real finite numbers (Honest Math).
// - Hours, phone, payment, parking and access come from the checked store list (ADR-136, ADR-143) and
//   only where it has them; hours go after 90 days, as on the cards. "Open until" is never in the HTML,
//   because the page can be cached (storeHours.ts).
// - "Real price drops" (price-vs-own-median, FR13/Gate 2) are the ONE honest discount the
//   engine computes — a SKU priced below its OWN rolling median, NOT a banner/promo % (which
//   carries no per-item signal). Rendered as plain prose only, never Offer/Product schema.
//   This page keeps the full list; the store card shows product boxes instead (ADR-131). Same
//   store gate as the card (DealFeed): a failed/stale store carries
//   NO drops (its current price — the drop's numerator — is itself untrustworthy), and a
//   sub-1%-display mover is suppressed. Fail-soft: a missing artifact yields no drops section.

const BASE_URL = 'https://gmaslist.com'

// ---- small pure helpers (mirror aboutRoute.ts / compareRoute.ts) ----

// Text-node escaping only (& < >). Store/deal text is scraped, hostile-by-premise.
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Attribute-context escaping: also neutralize the double-quote that breaks out of
// content="…" / href="…".
function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;')
}

// JSON-LD lives inside a <script> element; escape < so page/store text can never
// terminate the script element. < is valid JSON and parses back to "<".
function jsonLdScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c')
}

function isFiniteNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n)
}

function isHttpUrl(u: unknown): u is string {
  return typeof u === 'string' && /^https?:\/\//i.test(u)
}

// ---- price-drop helpers ----

// At most this many drops on one page — deepest discounts first. A store can carry dozens of
// movers after full-menu capture; the page shows the biggest honest drops, not an exhaustive list.
const MAX_STORE_DROPS = 12

// whole-number percent magnitude of the (negative) drop, e.g. -0.19 → 19
function dropPercent(pctVsMedian: number): number {
  return Math.round(Math.abs(pctVsMedian) * 100)
}

function money(n: number): string {
  return `$${n.toFixed(2)}`
}

// The one render filter: only honest-discount rows
// (`pctVsMedian < 0`) whose displayed whole-number percent is at least 1% survive. A sub-0.5%
// mover would render "0% below its usual" — a claimed drop with no visible magnitude — so it is
// suppressed (Honest Math).
export function renderableStoreDrops(rows: PriceVsOwnMedianRow[]): PriceVsOwnMedianRow[] {
  return rows.filter((r) => r.pctVsMedian < 0 && dropPercent(r.pctVsMedian) !== 0)
}

// This store's honest price drops, read fail-soft and gated exactly like the in-app card:
// a failed/stale store carries NO drops (mirrors DealFeed's status gate), otherwise the served
// price-vs-own-median rows are filtered to this store, kept only if renderable, sorted
// deepest-discount-first, and capped. A missing/malformed artifact → [] (readPriceVsOwnMedian
// already fail-softs), so this never throws and the section simply doesn't render.
export function storeDrops(store: Dispensary): PriceVsOwnMedianRow[] {
  if (store.status === 'failed' || store.status === 'stale') return []
  const report = readPriceVsOwnMedian()
  const rows = Array.isArray(report.data?.rows) ? report.data.rows : []
  return renderableStoreDrops(rows.filter((r) => r.dispensaryId === store.id))
    .sort((a, b) => a.pctVsMedian - b.pctVsMedian)
    .slice(0, MAX_STORE_DROPS)
}

// Parse "9226 34th Avenue NE, Tulalip, WA 98271" into a schema.org PostalAddress.
// Our committed addresses follow "STREET, CITY, ST ZIP" (geocodeStores.ts), so the
// strict match handles them; anything else fails soft to the whole string as
// streetAddress. addressRegion falls back to WA — the WA-only invariant guarantees
// it — and country is always US.
function buildPostalAddress(address: string): Record<string, string> {
  const m = address.match(/^\s*(.+?),\s*(.+?),\s*([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?\s*$/)
  if (m) {
    return {
      '@type': 'PostalAddress',
      streetAddress: m[1].trim(),
      addressLocality: m[2].trim(),
      addressRegion: m[3].toUpperCase(),
      postalCode: m[4],
      addressCountry: 'US',
    }
  }
  return {
    '@type': 'PostalAddress',
    streetAddress: address.trim(),
    addressRegion: 'WA',
    addressCountry: 'US',
  }
}

// LocalBusiness JSON-LD for one store. `url` is THIS page (the canonical page
// describing the store); the store's own website goes in `sameAs` to link the two
// as the same real-world entity. Phone and hours only as the page itself shows them.
export function buildStoreJsonLd(
  store: Dispensary,
  canonicalUrl: string,
  shown: { website?: string; phone?: string; hours?: Hours } = {},
): Record<string, unknown> {
  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${canonicalUrl}#store`,
    name: store.name,
    url: canonicalUrl,
    areaServed: { '@type': 'State', name: 'Washington' },
  }
  if (typeof store.address === 'string' && store.address.length > 0) {
    jsonLd.address = buildPostalAddress(store.address)
  }
  if (isFiniteNum(store.lat) && isFiniteNum(store.lng)) {
    jsonLd.geo = { '@type': 'GeoCoordinates', latitude: store.lat, longitude: store.lng }
  }
  const website = shown.website ?? store.url
  if (isHttpUrl(website)) {
    jsonLd.sameAs = [website]
  }
  // Google asks for the country code
  if (shown.phone !== undefined) jsonLd.telephone = `+1-${shown.phone}`
  if (shown.hours !== undefined) jsonLd.openingHoursSpecification = openingHoursJsonLd(shown.hours)
  return jsonLd
}

const PAGE_STYLE = `body {
        margin: 0;
        background: #0E1417;
        color: #e6edf0;
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
        line-height: 1.6;
      }
      main { max-width: 680px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
      h1 { font-size: 1.6rem; line-height: 1.3; }
      h2 { font-size: 1.2rem; margin-top: 2.25rem; }
      a { color: #35c2a0; }
      .open { font-size: 1.15rem; font-weight: 600; margin: 0; }
      .addr { color: #b6c2c6; margin: 0.15rem 0 0; }
      .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0.75rem 0; }
      .actions a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 0.9rem; border: 1px solid #2b6f60; border-radius: 13px; text-decoration: none; }
      .facts { display: grid; grid-template-columns: max-content 1fr; gap: 0.15rem 1rem; margin: 0; }
      .facts dt { color: #8a9aa0; }
      .facts dd { margin: 0; }
      .checked { margin: 0.35rem 0 0; font-size: 0.85rem; color: #8a9aa0; }
      .lede { border-left: 3px solid #35c2a0; padding-left: 1rem; color: #d7e0e3; }
      .notice { margin-top: 2.5rem; font-size: 0.85rem; color: #8a9aa0; }`

// "Month D, YYYY" in Pacific (the app's TZ) from a store's lastFetchedAt. Empty
// string when unparseable OR before 2021 (the never-ingested seed sentinel), so the
// page never prints a false "as of" date. Mirrors compareRoute.asOfPhrase's posture.
function asOfDate(iso: unknown): string {
  if (typeof iso !== 'string') return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t) || t < Date.UTC(2021, 0, 1)) return ''
  return new Date(t).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Los_Angeles',
  })
}

function plural(n: number, singular: string): string {
  return `${n} ${singular}${n === 1 ? '' : 's'}`
}

// One extractable sentence an AI answer engine can lift verbatim as THE answer to
// "deals at <store>" — honest counts only (active deals + renderable price drops,
// both already computed for this page), city and freshness stated when known.
export function buildDirectAnswer(
  store: Dispensary,
  dealCount: number,
  dropCount: number,
  now: Date = new Date(),
): string {
  const asOf = asOfDate(store.lastFetchedAt)
  const prefix = asOf ? `As of ${asOf}, ` : ''
  const city = parseCity(store.address)
  const place = city ? `a licensed cannabis retailer in ${city}, WA` : 'a licensed Washington cannabis retailer'
  // Past the display expiry nothing about "today" is known, so claim nothing (ADR-119).
  if (areDealsExpired(store.lastFetchedAt, now)) {
    const checked = asOf ? ` Its deals were last checked on ${asOf}, so current deals are not known.` : ' Its current deals are not known.'
    return `${store.name} is ${place}.${checked} Check with the store before you drive.`
  }
  if (dealCount === 0 && dropCount === 0) {
    return (
      `${prefix}${store.name} — ${place} — has no active deals right now. ` +
      `Deals are set by the retailer and change throughout the day; check back later.`
    )
  }
  const parts: string[] = [plural(dealCount, 'active deal')]
  if (dropCount > 0) parts.push(`${plural(dropCount, 'product')} priced below their recent usual`)
  const has = parts.length === 2 ? `${parts[0]} and ${parts[1]}` : parts[0]
  return (
    `${prefix}${store.name} — ${place} — has ${has}. ` +
    `See what is on special today and decide whether it is worth the drive.`
  )
}

// Pure page builder (exported for tests). `drops` are this store's honest price drops (already
// store-filtered + status-gated by the caller); renderableStoreDrops is re-applied here so a
// direct caller (test) still gets the display-honesty gate. Defaults to none so the deals-only
// page is unchanged when the price-vs-own-median fact is empty.
// Internal links from a store to its geo area's cheapest-price pages (ADR-107). The
// HONEST form of "cheapest <category> here": it points at the cross-store regional
// floors (Gate-1-safe), not a per-store menu category-min (which would need product
// data Render does not hold and brush the whole-catalog gate). Empty only when the store
// is in no nameable >= 2-store cluster. Since ADR-111 made region.categories
// freshness-invariant, this section no longer auto-hides when a region's floors are all
// stale — it still renders and links to the /compare pages (which carry their own
// "freshness unverified" caveat).
export function renderAreaLinksHtml(region: Region | undefined): string {
  if (!region || region.categories.length === 0) return ''
  const items = region.categories
    .map(
      (c) =>
        `        <li><a href="/compare/${c.slug}/${region.slug}">Cheapest ${escapeHtml(c.category)} in the ${escapeHtml(region.label)} area</a></li>`,
    )
    .join('\n')
  return `<h2>Cheapest in the ${escapeHtml(region.label)} area</h2>
      <p>Compare prices against nearby licensed ${escapeHtml(region.label)}-area stores:</p>
      <ul>
${items}
        <li><a href="/compare/${region.slug}">All ${escapeHtml(region.label)}-area price comparisons</a></li>
      </ul>`
}

// The checked list's website, where data.json only has the address of the store's menu on dutchie.com:
// the button says "Store's website", so it has to lead to one.
function storeWebsite(store: Dispensary, listed: DirectoryStore | undefined): string | undefined {
  const isMenuHost = isHttpUrl(store.url) && /^(www\.)?dutchie\.com$/.test(new URL(store.url).hostname)
  if ((isMenuHost || !isHttpUrl(store.url)) && isHttpUrl(listed?.website)) return listed.website
  return isHttpUrl(store.url) ? store.url : undefined
}

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

// What someone needs before driving off, first on the page (ADR-143): open or not, where, how to get
// there or call, then the usual hours and what the store says about paying, parking and access.
function visitHtml(
  store: Dispensary,
  listed: DirectoryStore | undefined,
  hours: Hours | undefined,
  website: string | undefined,
  checkedOn: string | undefined,
): string {
  const hasAddress = typeof store.address === 'string' && store.address.length > 0
  const mayBeClosed = listed?.status === 'unclear'
  const links = [
    hasAddress
      ? `<a href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(store.address as string)}" target="_blank" rel="noopener">Directions</a>`
      : '',
    listed?.phone !== undefined
      ? `<a href="tel:+1-${escapeAttr(listed.phone)}">Call ${escapeHtml(listed.phone)}</a>`
      : '',
    website !== undefined
      ? `<a id="store-site" data-id="${escapeAttr(store.id)}" data-name="${escapeAttr(store.name)}" href="${escapeAttr(website)}" rel="nofollow noopener" target="_blank">Store's website</a>`
      : '',
  ].filter((link) => link !== '')
  const facts: [label: string, html: string][] = []
  if (hours !== undefined) {
    facts.push(['Usual hours', hoursLines(hours).map((line) => escapeHtml(upperFirst(line))).join('<br>')])
  }
  if (listed?.payment !== undefined) facts.push(['Payment', escapeHtml(listed.payment)])
  if (listed?.parking !== undefined) facts.push(['Parking', escapeHtml(listed.parking)])
  if (listed?.wheelchairAccess === true) facts.push(['Access', 'Wheelchair accessible'])
  if (listed?.entrance !== undefined) facts.push(['Entrance', escapeHtml(listed.entrance)])
  const checked = checkedOn !== undefined ? asOfDate(`${checkedOn}T12:00:00Z`) : ''
  const openLine = mayBeClosed
    ? '<p class="open">May have closed: check first</p>'
    : hours !== undefined
      ? '<p class="open" id="open-now" hidden></p>'
      : '<p class="open">Hours not checked</p>'
  return [
    openLine,
    hasAddress ? `<p class="addr">${escapeHtml(store.address as string)}</p>` : '',
    links.length > 0 ? `<p class="actions">${links.join('')}</p>` : '',
    facts.length > 0
      ? `<dl class="facts">${facts.map(([label, html]) => `<dt>${label}</dt><dd>${html}</dd>`).join('')}</dl>`
      : '',
    listed !== undefined && checked !== ''
      ? `<p class="checked">Checked on ${checked}${hours !== undefined ? ", the hours on the store's own page" : ''}.</p>`
      : '',
  ]
    .filter((part) => part !== '')
    .join('\n      ')
}

// The way from one store to all the others near it (ADR-142). '' without a county or a store list.
function countyLinkHtml(directory: StoreDirectory | undefined, county: string | undefined): string {
  if (directory === undefined || county === undefined) return ''
  const count = storesIn(directory, county).length
  return `<p><a href="${countyPath(county)}">See all ${count} legal weed stores in ${escapeHtml(county)} County</a>, with address and hours.</p>`
}

export function renderStoreHtml(
  store: Dispensary,
  drops: PriceVsOwnMedianRow[] = [],
  region?: Region,
  now: Date = new Date(),
  directory?: StoreDirectory,
): string {
  const listed = directory?.stores.find((s) => s.id === store.id)
  const mayShowHours = directory !== undefined && areHoursCurrent(directory, now) && listed?.status === 'listed'
  const hours = mayShowHours ? (listed?.hours ?? undefined) : undefined
  const website = storeWebsite(store, listed)
  // Same display expiry as the home feed: cached deals this old are never shown as active.
  const expired = areDealsExpired(store.lastFetchedAt, now)
  const activeDeals = expired ? [] : store.deals
  const canonicalUrl = `${BASE_URL}/store/${store.id}`
  const title = `${store.name} — Cannabis Deals${hours !== undefined ? ', Hours' : ''} & Location | Gmas List`
  const description =
    `Current publicly available cannabis deals and the ${hours !== undefined ? 'opening hours and location' : 'location'} ` +
    `of ${store.name}, a licensed Washington retailer. See what is on special today and decide whether it is worth the drive. ` +
    `Gmas List is an independent information service, not a cannabis seller.`

  // buildApiData already filtered deals to the active set; render them plainly. Without one, the
  // sentence under the heading says so (buildDirectAnswer).
  const dealsHtml =
    activeDeals.length > 0
      ? `<ul>${activeDeals
          .map((deal) => `<li>${escapeHtml(String(deal.description ?? ''))}</li>`)
          .join('')}</ul>`
      : ''

  // "Real price drops" — the one honest, per-item discount (below this SKU's own rolling median).
  // Plain prose only; NEVER Offer/Product schema. Rendered only when this store has renderable drops.
  const renderableDrops = renderableStoreDrops(drops)
  const dropsHtml =
    renderableDrops.length > 0
      ? `<h2>Real price drops</h2>
      <p>Products currently priced below their own recent typical price at this store, based on observed price history:</p>
      <ul>${renderableDrops
        .map((drop) => {
          const optionPart = drop.option ? ` (${escapeHtml(drop.option)})` : ''
          return `<li>${escapeHtml(drop.name)}${optionPart} — ${dropPercent(drop.pctVsMedian)}% below its usual: ${money(drop.currentPrice)} vs ${money(drop.medianPrice)} usual</li>`
        })
        .join('')}</ul>`
      : ''

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#0E1417" />
    ${GA_HEAD_SNIPPET}
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeAttr(description)}" />
    <link rel="canonical" href="${escapeAttr(canonicalUrl)}" />
    ${socialMetaTags({ title, description, url: canonicalUrl })}
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <script type="application/ld+json">${jsonLdScript(buildStoreJsonLd(store, canonicalUrl, { website, phone: listed?.phone, hours }))}</script>
    <style>
      ${PAGE_STYLE}
    </style>
  </head>
  <body>
    <main>
      <p><a id="back" href="/">&larr; Back to the deals</a></p>

      <h1>${escapeHtml(store.name)}</h1>
      ${visitHtml(store, listed, hours, website, directory?.checkedOn)}
      <script>${storePageScript(hours !== undefined ? openStatusChanges(hours, now) : [])}</script>

      <h2>Deals active today</h2>
      ${dealsHtml}
      <p class="lede">${escapeHtml(buildDirectAnswer(store, activeDeals.length, renderableDrops.length, now))}</p>

      ${dropsHtml}

      ${renderAreaLinksHtml(region)}

      ${countyLinkHtml(directory, listed?.county)}

      <p class="notice">${escapeHtml(AGE_NOTICE)}</p>
      ${positioningDisclaimerHtml('notice')}
    </main>
  </body>
</html>
`
}

function notFoundHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Store not found | Gmas List</title>
  </head>
  <body>
    <main style="max-width:680px;margin:0 auto;padding:2.5rem 1.25rem;font-family:system-ui,sans-serif">
      <h1>Store not found</h1>
      <p>We do not have a page for that store. <a href="/">Back to the deals</a>.</p>
    </main>
  </body>
</html>
`
}

function readDirectory(): StoreDirectory | undefined {
  try {
    return loadStoreDirectory()
  } catch {
    return undefined // no list → the plain 404, or a store page without hours, phone and county link
  }
}

// GET /store/:slug — per-store page + LocalBusiness JSON-LD.
export function storeRoute(req: Request, res: Response) {
  let data
  try {
    data = buildApiData()
  } catch (err) {
    // data.json unreadable/malformed is a transient server fault, not a missing
    // store — 500 (mirrors dataRoute), never a misleading 404.
    console.error('[storeRoute]', err)
    res
      .status(500)
      .type('html')
      .send('<!doctype html><meta charset="utf-8"><title>Gmas List</title><p>Temporarily unavailable.</p>')
    return
  }

  const slug = String(req.params.slug ?? '').toLowerCase()
  const store = data.dispensaries.find((d) => d.id.toLowerCase() === slug)

  if (!store) {
    // A page taken down (ADR-124) leads to its county's list, where the store still stands (ADR-139).
    // The hour's cache lets the page come back under its own address when the store does.
    const county = isTakenDown(slug)
      ? readDirectory()?.stores.find((s) => s.id === slug)?.county
      : undefined
    if (county !== undefined) {
      res.set('Cache-Control', 'public, max-age=3600').redirect(301, countyPath(county))
      return
    }
    // Short cache: a store could be added in a later deploy.
    res.status(404).set('Cache-Control', 'public, max-age=60').type('html').send(notFoundHtml())
    return
  }

  // The store's geo area (ADR-107), for the "cheapest in the <area>" internal links.
  // Read fail-soft: a missing/malformed regional artifact yields no region → the
  // section simply doesn't render (readRegions already fail-softs, never throws).
  let region
  try {
    region = regionForStore(readRegions().regions, store.id)
  } catch {
    region = undefined
  }

  // Deals churn hourly, so keep this short-lived — long enough to absorb crawl
  // bursts, short enough that the "active today" list never goes badly stale.
  res.set('Cache-Control', 'public, max-age=300')
  res.type('html').send(renderStoreHtml(store, storeDrops(store), region, new Date(), readDirectory()))
}
