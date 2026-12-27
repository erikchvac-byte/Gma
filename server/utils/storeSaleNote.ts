import type { Deal, Dispensary } from '../../client/src/types/index.js'
import { parseDealScope } from './dealScope.js'
import { asOfTimePhrase, escapeHtml } from './ssrPage.js'

// ADR-126. Prices are collected once a night, and some stores switch their whole-store sale off
// when they close. Their collected prices are then full prices, while the shopper pays less all
// day. We never compute a price from a banner percentage (dealScope.ts honesty gate 1), so the
// price pages name the stores instead and link to each one's page, which shows the sale. The
// percentage itself stays off the price pages (compareRoute.ts honesty contract, Gate 2).

// Below this share of sale-priced products, a store's collected prices do not carry a
// whole-store sale. A store whose sale was on carries it on nearly every product.
const SALE_IN_PRICES_SHARE = 0.5

const ALL_ONLINE_ORDERS = /%\s*off\s+(all\s+)?online\s+orders?\b/

export interface StoreSale {
  dispensaryId: string
  storeName: string
}

function isWholeStoreSale(deal: Deal): boolean {
  return [deal.description, deal.providerNote].some(
    (text) =>
      !!text &&
      (parseDealScope({ ...deal, description: text }).kind === 'storewide' ||
        ALL_ONLINE_ORDERS.test(text.toLowerCase())),
  )
}

// `dispensaries` must hold only the deals active right now (buildApiData does that).
// `salePricedShare` is from the disparities artifact; without it nothing can be claimed.
export function salesMissingFromPrices(
  dispensaries: Dispensary[],
  salePricedShare: Record<string, number> | undefined,
): StoreSale[] {
  if (!salePricedShare) return []
  const out: StoreSale[] = []
  for (const d of dispensaries) {
    // an old deal list cannot say what is on now
    if (d.stale || (d.status !== undefined && d.status !== 'ok')) continue
    const share = Object.hasOwn(salePricedShare, d.id) ? salePricedShare[d.id] : undefined
    if (typeof share !== 'number' || share >= SALE_IN_PRICES_SHARE) continue
    if (d.deals.some(isWholeStoreSale)) out.push({ dispensaryId: d.id, storeName: d.name })
  }
  return out
}

// The paragraph for one page, limited to the stores that page quotes. '' when there is none.
export function saleNoteHtml(sales: StoreSale[], storeIds: Iterable<string>, asOf: string): string {
  const onPage = new Set(storeIds)
  const shown = sales.filter((s) => onPage.has(s.dispensaryId))
  if (shown.length === 0) return ''
  const checked = asOfTimePhrase(asOf)
  const stores = shown
    .map((s) => `<a href="/store/${encodeURIComponent(s.dispensaryId)}">${escapeHtml(s.storeName)}</a>`)
    .join(', ')
  const one = shown.length === 1
  return `
      <p><strong>These prices leave out ${one ? 'a store-wide sale' : 'store-wide sales'}.</strong> Prices were last checked${checked ? ` ${escapeHtml(checked)}` : ' earlier'}, when the ${one ? 'sale this store has posted was not in its' : 'sales these stores have posted were not in their'} menu prices. ${one ? 'It' : 'They'} can be cheaper than shown here: ${stores}.</p>`
}
