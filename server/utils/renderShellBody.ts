import type { ApiDataResponse } from '../../client/src/types/index.js'
import { positioningDisclaimerHtml } from './positioningDisclaimer.js'
import { areDealsExpired } from './dealExpiry.js'
import { countyPath } from './countyStores.js'
import { loadStoreDirectory } from './storeDirectory.js'

// WA WAC 314-55-155 age/health notice, rendered into the crawler-visible server
// HTML so a non-JS crawler (and the sub-second pre-hydration DOM) sees an age
// statement alongside the deal facts. Kept as a server-side literal because the
// client TS constant (client/src/constants/legal.ts AGE_GATE_WARNINGS) is not
// importable across the server tsconfig — if the statute text changes, update
// BOTH. (Story AC8, ratified 2026-07-23.)
export const AGE_NOTICE =
  'For use only by adults 21 and older. Keep out of the reach of children. ' +
  'This product has intoxicating effects and may be habit forming.'

// Text-node escaping only (& < >) — mirrors compareRoute.ts / aboutRoute.ts.
// Every interpolated store/deal string is scraped and hostile-by-premise.
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Attribute-context escaping for the /store/<id> href. Store ids are controlled
// [a-z0-9-] slugs, but escape defensively so a malformed id can never break out
// of the attribute (mirrors compareRoute's escapeAttr).
function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;')
}

// Build crawler-visible, human-readable HTML of the CURRENT active deals/stores
// for the homepage shell body (SEO Phase 0a-HTML). The caller splices this INSIDE
// `<div id="root">`, a crawler-only sink React's createRoot wipes on hydration —
// so humans never see it in steady state, only non-JS crawlers (GPTBot, Perplexity,
// OAI-/Claude-SearchBot) and the brief pre-hydration DOM. Built from the SAME
// buildApiData() payload already injected as window.__GMA_DATA__ (no new data path,
// no new exposure; /api/data and /compare already publish this un-gated).
//
// Only stores that currently have ≥1 active deal are rendered (buildApiData already
// filtered each store's deals to the active set). Description is the sanitized,
// length-capped, blocklisted deal text from the normalizeDeals chokepoint
// (compliance-launch-gate) — escaped here, never re-sanitized. String coercion on
// `description` is defensive fail-soft so one odd record can never throw a 500.
//
// A store whose deals are past the display expiry is left out, exactly as the hydrated feed
// shows it as "No current deals" (ADR-119): this HTML must not list month-old specials.
// Every legal store in the four counties, with or without a deal, under the deals (ADR-139): a name, an
// address and a phone number each, and a link to the county page with the hours and the closest store
// to each town. A store with a page of its own is a link to it, deal or no deal (ADR-142); the ones taken
// down (ADR-124) are not in `dispensaries` and stay plain. '' when the list isn't in the data.
function storeListHtml(data: ApiDataResponse): string {
  if (data.storeList === undefined) return ''
  const countyOf = new Map(loadStoreDirectory().stores.map((s) => [s.id, s.county]))
  const withPage = new Set(data.dispensaries.map((d) => d.id))
  const { counties, stores } = data.storeList
  const sections = counties.map((county) => {
    const items = stores
      .filter((s) => countyOf.get(s.id) === county)
      .sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name))
      .map((s) => {
        const phone = s.phone === undefined ? '' : `, ${s.phone}`
        const name = withPage.has(s.id)
          ? `<a href="/store/${escapeAttr(s.id)}">${escapeHtml(s.name)}</a>`
          : escapeHtml(s.name)
        return `<li>${name}${escapeHtml(`, ${s.address}, ${s.city}, WA ${s.zip}${phone}`)}</li>`
      })
      .join('')
    return `<h3><a href="${escapeAttr(countyPath(county))}">Legal weed stores in ${escapeHtml(county)} County</a></h3><ul>${items}</ul>`
  })
  return (
    `<h2>All ${stores.length} legal cannabis dispensaries in ${escapeHtml(counties.join(', '))} counties</h2>` +
    sections.join('')
  )
}

export function renderShellBody(data: ApiDataResponse, now: Date = new Date()): string {
  const sections = data.dispensaries
    .filter((store) => store.deals.length > 0 && !areDealsExpired(store.lastFetchedAt, now))
    .map((store) => {
      const deals = store.deals
        .map((deal) => `<li>${escapeHtml(String(deal.description ?? ''))}</li>`)
        .join('')
      const address =
        typeof store.address === 'string' && store.address.length > 0
          ? `<p>${escapeHtml(store.address)}</p>`
          : ''
      // Link the store name to its dedicated crawlable page (/store/<id>,
      // storeRoute.ts) so crawlers have an internal link path to each store's
      // LocalBusiness page, not just the sitemap. Crawler-only, like this whole
      // body — createRoot wipes #root on hydration.
      const heading = `<h2><a href="/store/${escapeAttr(store.id)}">${escapeHtml(store.name)}</a></h2>`
      return `<section>${heading}${address}<ul>${deals}</ul></section>`
    })
    .join('')

  return (
    '<h1>Cannabis deals worth the drive at licensed Washington retailers</h1>' +
    `<p>${escapeHtml(AGE_NOTICE)}</p>` +
    sections +
    storeListHtml(data) +
    `<p><a href="/price-index">Weed prices compared between dispensaries</a></p>` +
    // Entity-positioning disclaimer (independent info service, not a seller) — the
    // audit found this crawler-visible body carried no negation. No class: this body
    // is spliced inside #root and wiped on hydration, so only the text is load-bearing.
    positioningDisclaimerHtml()
  )
}
