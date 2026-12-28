import { vi, describe, it, expect, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) }
})

// The per-store page reads the served price-vs-own-median fact for "Real price drops". Mock the
// reader so these tests never touch the real committed derived file (which would inject
// unpredictable real rows for a real store id like example-store). Default: empty → no drops
// section, so every non-drops test renders the deals-only page deterministically.
const { mockReadDrops } = vi.hoisted(() => ({ mockReadDrops: vi.fn() }))
vi.mock('./valueRoute.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./valueRoute.js')>()
  return { ...actual, readPriceVsOwnMedian: mockReadDrops }
})

// The page now resolves the store's geo region (ADR-107) for the "cheapest in the
// <area>" links. Mock readRegions so route tests stay deterministic and never read
// the real committed regional-price-floor.json / data.json. Default: no regions →
// no area section, so the deals-only assertions render deterministically.
const { mockReadRegions } = vi.hoisted(() => ({ mockReadRegions: vi.fn() }))
vi.mock('./compareRoute.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./compareRoute.js')>()
  return { ...actual, readRegions: mockReadRegions }
})

import { readFileSync } from 'node:fs'
import { storeRoute, renderStoreHtml, buildStoreJsonLd, storeDrops, buildDirectAnswer, renderAreaLinksHtml } from './storeRoute.js'
import type { Dispensary } from '../../client/src/types/index.js'
import type { PriceVsOwnMedianRow } from '../utils/priceVsOwnMedian.js'
import type { Region } from '../utils/regionModel.js'
import type { DirectoryStore, StoreDirectory } from '../utils/storeDirectory.js'

const mockedReadFileSync = vi.mocked(readFileSync)

const EMPTY_DROPS_ENVELOPE = { data: { rows: [] }, excluded: [], coverage: {}, generatedAt: new Date(0).toISOString() }
function dropsEnvelope(rows: Partial<PriceVsOwnMedianRow>[]) {
  return { ...EMPTY_DROPS_ENVELOPE, data: { rows } }
}

beforeEach(() => {
  mockReadDrops.mockReturnValue(EMPTY_DROPS_ENVELOPE)
  mockReadRegions.mockReturnValue({ regions: [], generatedAt: new Date(0).toISOString(), nameById: new Map() })
})

function makeRegion(over: Partial<Region> = {}): Region {
  return {
    slug: 'everett',
    label: 'Everett',
    cities: ['Everett'],
    clusterId: 'a-store',
    memberDispensaryIds: ['example-store', 'a-store'],
    storeCount: 12,
    floors: [],
    categories: [
      { category: 'Concentrate', slug: 'concentrate', floorCount: 63 },
      { category: 'Flower', slug: 'flower', floorCount: 151 },
    ],
    ...over,
  }
}

const app = express()
app.get('/store/:slug', storeRoute)

// Minimal well-formed data.json with two stores: one with active deals + full
// geo/address, one dealless. Written through the mocked readFileSync so buildApiData
// picks it up. lastFetchedAt is fresh so the deals survive filterActiveDeals.
function seedDataJson(overrides: Partial<Dispensary>[] = []) {
  const fresh = new Date().toISOString()
  const stores = overrides.length
    ? overrides
    : [
        {
          id: 'example-store',
          name: 'Remedy Tulalip',
          url: 'https://remedytulalip.com/',
          address: '9226 34th Avenue NE, Tulalip, WA 98271',
          lat: 48.0803125,
          lng: -122.1861767,
          distanceMiles: 2.5,
          lastFetchedAt: fresh,
          stale: false,
          deals: [
            { type: 'daily', description: '15% Off Edibles', discountPct: 15, startTime: null, endTime: null, daysValid: ['everyday'] },
          ],
        },
        {
          id: 'dealless-store',
          name: 'Dealless Store',
          url: 'https://example.test/',
          address: '1 Main St, Everett, WA 98201',
          lat: 47.9,
          lng: -122.2,
          distanceMiles: 5,
          lastFetchedAt: fresh,
          stale: false,
          deals: [],
        },
      ]
  mockedReadFileSync.mockReturnValueOnce(
    JSON.stringify({ meta: { lastScraperRun: fresh, gasPrice: 4, gasPriceUpdatedAt: fresh }, dispensaries: stores }),
  )
}

describe('GET /store/:slug', () => {
  it('renders the store name, address, active deals, and canonical for a known store', async () => {
    seedDataJson()
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(200)
    expect(res.type).toMatch(/html/)
    expect(res.text).toContain('<h1>Remedy Tulalip</h1>')
    expect(res.text).toContain('9226 34th Avenue NE, Tulalip, WA 98271')
    expect(res.text).toContain('15% Off Edibles')
    expect(res.text).toContain('<link rel="canonical" href="https://gmaslist.com/store/example-store" />')
    // Social meta: og:title carries the store name, og:url the canonical.
    expect(res.text).toContain('<meta property="og:title" content="Remedy Tulalip')
    expect(res.text).toContain('<meta property="og:url" content="https://gmaslist.com/store/example-store" />')
    expect(res.text).toContain('<meta name="twitter:card" content="summary_large_image" />')
  })

  it('emits LocalBusiness JSON-LD with structured address + geo, never Product/Offer', async () => {
    seedDataJson()
    const res = await request(app).get('/store/example-store')

    const m = res.text.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)
    expect(m).toBeTruthy()
    const ld = JSON.parse(m![1].replace(/\\u003c/g, '<'))
    expect(ld['@type']).toBe('LocalBusiness')
    expect(ld.address).toMatchObject({
      '@type': 'PostalAddress',
      streetAddress: '9226 34th Avenue NE',
      addressLocality: 'Tulalip',
      addressRegion: 'WA',
      postalCode: '98271',
      addressCountry: 'US',
    })
    expect(ld.geo).toMatchObject({ '@type': 'GeoCoordinates', latitude: 48.0803125, longitude: -122.1861767 })
    expect(ld.sameAs).toEqual(['https://remedytulalip.com/'])
    // Compliance: no seller/commerce schema anywhere on the page.
    expect(res.text).not.toContain('AggregateOffer')
    expect(res.text).not.toContain('"@type":"Offer"')
    expect(res.text).not.toContain('"@type":"Product"')
  })

  it('deliberately omits distance from the crawlable HTML', async () => {
    seedDataJson()
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(200)
    expect(res.text).not.toMatch(/2\.5\s*mi/i)
    expect(res.text.toLowerCase()).not.toContain('distance')
  })

  it('renders an honest empty state (still 200 + JSON-LD) for a store with no active deals', async () => {
    seedDataJson()
    const res = await request(app).get('/store/dealless-store')

    expect(res.status).toBe(200)
    expect(res.text).toContain('has no active deals right now')
    expect(res.text).toContain('"@type":"LocalBusiness"')
  })

  it('404s (short cache) an unknown store slug', async () => {
    seedDataJson()
    const res = await request(app).get('/store/no-such-store')

    expect(res.status).toBe(404)
    expect(res.text).toContain('Store not found')
    expect(res.headers['cache-control']).toContain('max-age=60')
  })

  it('escapes hostile store/deal text so it cannot break out of markup or the JSON-LD script', async () => {
    seedDataJson([
      {
        id: 'evil-store',
        name: 'Evil </script><script>alert(1)</script>',
        url: 'https://evil.test/',
        address: '1 A St, Everett, WA 98201',
        lat: 47.9,
        lng: -122.2,
        lastFetchedAt: new Date().toISOString(),
        stale: false,
        deals: [
          { type: 'daily', description: 'SAVE $$$ <img src=x onerror=alert(1)>', discountPct: null, startTime: null, endTime: null, daysValid: ['everyday'] },
        ],
      } as Partial<Dispensary>,
    ])
    const res = await request(app).get('/store/evil-store')

    expect(res.status).toBe(200)
    expect(res.text).not.toContain('<script>alert(1)</script>')
    expect(res.text).not.toContain('<img src=x onerror=alert(1)>')
    // Escaped forms are present instead.
    expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('returns 500 (not a misleading 404) when data.json is unreadable', async () => {
    mockedReadFileSync.mockImplementationOnce(() => {
      throw new Error('ENOENT')
    })
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(500)
  })
})

describe('buildStoreJsonLd (unit)', () => {
  it('omits geo when coordinates are missing/non-finite (Honest Math)', () => {
    const store = {
      id: 's',
      name: 'S',
      url: 'not-a-url',
      address: 'somewhere unparseable',
      deals: [],
    } as unknown as Dispensary
    const ld = buildStoreJsonLd(store, 'https://gmaslist.com/store/s')

    expect(ld.geo).toBeUndefined()
    expect(ld.sameAs).toBeUndefined() // non-http url dropped
    // Unparseable address falls back to the whole string + WA region.
    expect(ld.address).toMatchObject({ streetAddress: 'somewhere unparseable', addressRegion: 'WA', addressCountry: 'US' })
  })
})

function dropRow(overrides: Partial<PriceVsOwnMedianRow> = {}): PriceVsOwnMedianRow {
  return {
    dispensaryId: 'example-store',
    productId: 'p1',
    name: 'Blue Dream 3.5g',
    category: 'Flower',
    option: '3.5g',
    currentPrice: 9,
    medianPrice: 18,
    pctVsMedian: -0.5,
    observedDays: 14,
    ...overrides,
  }
}

describe('GET /store/:slug — real price drops', () => {
  it("renders this store's honest below-median drops as plain prose, never Offer/Product", async () => {
    seedDataJson()
    mockReadDrops.mockReturnValue(
      dropsEnvelope([dropRow(), dropRow({ dispensaryId: 'other-store', name: 'Not Mine' })]),
    )
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(200)
    expect(res.text).toContain('Real price drops')
    expect(res.text).toContain('Blue Dream 3.5g (3.5g) — 50% below its usual: $9.00 vs $18.00 usual')
    // a drop belonging to another store must never appear on this store's page
    expect(res.text).not.toContain('Not Mine')
    // the honest discount is prose only — still no seller/commerce schema anywhere
    expect(res.text).not.toContain('"@type":"Offer"')
    expect(res.text).not.toContain('"@type":"Product"')
  })

  it('omits the drops section entirely when the store has no renderable drops', async () => {
    seedDataJson()
    mockReadDrops.mockReturnValue(EMPTY_DROPS_ENVELOPE)
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(200)
    expect(res.text).not.toContain('Real price drops')
  })
})

describe('storeDrops (unit)', () => {
  const store = { id: 'example-store', name: 'R', url: 'https://x.test/', deals: [] } as unknown as Dispensary

  it('filters to this store, keeps only renderable drops, and sorts deepest-discount first', () => {
    mockReadDrops.mockReturnValue(
      dropsEnvelope([
        dropRow({ productId: 'a', pctVsMedian: -0.1 }),
        dropRow({ productId: 'b', pctVsMedian: -0.4 }),
        dropRow({ productId: 'c', pctVsMedian: 0.2 }), // above-median premium → dropped
        dropRow({ productId: 'd', pctVsMedian: -0.001 }), // sub-1% display → dropped
        dropRow({ productId: 'e', dispensaryId: 'other-store' }), // another store → dropped
      ]),
    )
    expect(storeDrops(store).map((r) => r.productId)).toEqual(['b', 'a'])
  })

  it('caps the page at 12 drops', () => {
    const many = Array.from({ length: 20 }, (_, i) => dropRow({ productId: `p${i}`, pctVsMedian: -0.1 - i / 100 }))
    mockReadDrops.mockReturnValue(dropsEnvelope(many))
    expect(storeDrops(store)).toHaveLength(12)
  })

  it('returns no drops for a failed or stale store (its current price is untrustworthy)', () => {
    mockReadDrops.mockReturnValue(dropsEnvelope([dropRow()]))
    const stale = { ...store, status: 'stale' } as unknown as Dispensary
    const failed = { ...store, status: 'failed' } as unknown as Dispensary
    expect(storeDrops(stale)).toEqual([])
    expect(storeDrops(failed)).toEqual([])
  })
})

describe('renderStoreHtml (unit)', () => {
  it('renders passed-in drops and applies the sub-1% display gate', () => {
    const store = { id: 'x', name: 'X', url: 'https://x.test/', deals: [] } as unknown as Dispensary
    const html = renderStoreHtml(store, [
      { dispensaryId: 'x', productId: 'p', name: 'Widget', category: 'Flower', option: '1g', currentPrice: 5, medianPrice: 10, pctVsMedian: -0.5, observedDays: 10 },
      { dispensaryId: 'x', productId: 'q', name: 'TooSmall', category: 'Flower', option: '1g', currentPrice: 5, medianPrice: 5, pctVsMedian: -0.001, observedDays: 10 },
    ])
    expect(html).toContain('Real price drops')
    expect(html).toContain('Widget (1g) — 50% below its usual: $5.00 vs $10.00 usual')
    expect(html).not.toContain('TooSmall') // sub-1% display mover suppressed
  })

  it('produces exactly one canonical link and one JSON-LD block', () => {
    const store = {
      id: 'x',
      name: 'X',
      url: 'https://x.test/',
      address: '1 A St, Everett, WA 98201',
      lat: 47.9,
      lng: -122.2,
      deals: [],
    } as unknown as Dispensary
    const html = renderStoreHtml(store)

    expect(html.match(/rel="canonical"/g)).toHaveLength(1)
    expect(html.match(/application\/ld\+json/g)).toHaveLength(1)
  })
})

describe('buildDirectAnswer (extractable lede)', () => {
  const base = {
    id: 'example-store',
    name: 'Remedy Tulalip',
    url: 'https://x.test/',
    address: '9226 34th Avenue NE, Tulalip, WA 98271',
    lastFetchedAt: '2026-07-28T18:00:00.000Z',
    deals: [],
  } as unknown as Dispensary
  const now = new Date('2026-07-28T20:00:00.000Z')

  it('states freshness, city, and honest counts of deals and drops', () => {
    const s = buildDirectAnswer(base, 4, 2, now)
    expect(s).toContain('As of July 28, 2026,')
    expect(s).toContain('Remedy Tulalip — a licensed cannabis retailer in Tulalip, WA —')
    expect(s).toContain('has 4 active deals and 2 products priced below their recent usual')
    expect(s).toContain('worth the drive')
  })

  it('singularizes counts and drops the drops clause when there are none', () => {
    expect(buildDirectAnswer(base, 1, 0, now)).toContain('has 1 active deal.')
    expect(buildDirectAnswer(base, 1, 0, now)).not.toContain('below their recent usual')
  })

  it('renders an honest empty state when there is nothing active', () => {
    expect(buildDirectAnswer(base, 0, 0, now)).toContain('has no active deals right now')
  })

  it('omits the "As of" date on an unparseable / never-ingested timestamp', () => {
    const seed = { ...base, lastFetchedAt: new Date(0).toISOString() } as Dispensary
    expect(buildDirectAnswer(seed, 3, 0)).not.toContain('As of')
    expect(buildDirectAnswer(seed, 3, 0)).toContain('Remedy Tulalip')
  })

  it('falls back to a generic place when the address has no parseable city', () => {
    const noCity = { ...base, address: undefined } as Dispensary
    expect(buildDirectAnswer(noCity, 2, 0, now)).toContain('a licensed Washington cannabis retailer')
  })
})

describe('renderAreaLinksHtml (store → area cheapest pages)', () => {
  it('links each of the region categories plus the region index', () => {
    const html = renderAreaLinksHtml(makeRegion())
    expect(html).toContain('Cheapest in the Everett area')
    expect(html).toContain('href="/compare/concentrate/everett">Cheapest Concentrate in the Everett area')
    expect(html).toContain('href="/compare/flower/everett">Cheapest Flower in the Everett area')
    expect(html).toContain('href="/compare/everett">All Everett-area price comparisons')
  })

  it('renders nothing when the store is in no region or the region has no live floors', () => {
    expect(renderAreaLinksHtml(undefined)).toBe('')
    expect(renderAreaLinksHtml(makeRegion({ categories: [] }))).toBe('')
  })
})

describe('GET /store/:slug — geo deepening (ADR-107)', () => {
  it('injects the direct-answer lede and the area links when the store is in a region', async () => {
    seedDataJson()
    mockReadRegions.mockReturnValue({
      regions: [makeRegion()],
      generatedAt: new Date().toISOString(),
      nameById: new Map(),
    })
    const res = await request(app).get('/store/example-store')

    expect(res.status).toBe(200)
    expect(res.text).toContain('class="lede"')
    expect(res.text).toContain('Remedy Tulalip — a licensed cannabis retailer in Tulalip, WA —')
    expect(res.text).toContain('Cheapest in the Everett area')
    expect(res.text).toContain('href="/compare/concentrate/everett"')
  })

  it('omits the area section for a store in no region, still 200', async () => {
    seedDataJson()
    // default mockReadRegions returns no regions
    const res = await request(app).get('/store/example-store')
    expect(res.status).toBe(200)
    expect(res.text).not.toContain('area price comparisons')
    // the lede still renders (it does not depend on a region)
    expect(res.text).toContain('class="lede"')
  })
})

describe('what a visitor needs before driving (ADR-143)', () => {
  const now = new Date('2027-01-06T12:00:00-08:00')
  const day: [string, string] = ['08:00', '22:00']
  const listed: DirectoryStore = {
    id: 'a', name: 'Store A', address: '1 Main St', city: 'Everett', zip: '98201', county: 'Snohomish', licence: '1',
    status: 'listed', position: { lat: 48, lng: -122, precision: 'address', source: 'test' },
    phone: '360-555-0100', website: 'https://store-a.test/',
    hours: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: ['09:00', '21:00'] },
    hoursSource: 'https://store-a.test/', payment: 'Cash only, ATM', parking: 'Parking lot', wheelchairAccess: true,
    note: 'a working note', hoursElsewhere: 'Mon-Sun 1 AM to 2 AM',
  }
  const store = {
    id: 'a', name: 'Store A', url: 'https://dutchie.com/dispensary/store-a', address: '1 Main St, Everett, WA 98201',
    lastFetchedAt: '2027-01-06T19:00:00Z', deals: [],
  } as unknown as Dispensary
  const directory = (over: Partial<DirectoryStore> = {}, checkedOn = '2026-12-28'): StoreDirectory => ({
    checkedOn, counties: ['Snohomish'], stores: [{ ...listed, ...over }],
  })
  const html = (over: Partial<DirectoryStore> = {}, checkedOn?: string, s = store) =>
    renderStoreHtml(s, [], undefined, now, directory(over, checkedOn))
  const ld = (page: string) => JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)![1])

  it('puts open or not, address, directions, phone and hours before the deals', () => {
    const page = html()
    const order = [
      '<h1>Store A</h1>', 'id="open-now"', '1 Main St, Everett, WA 98201</p>', '>Directions</a>', 'href="tel:+1-360-555-0100"',
      "Store's website", 'Mon to Sat 8 AM to 10 PM<br>Sun 9 AM to 9 PM', 'Cash only, ATM', 'Parking lot', 'Wheelchair accessible',
      "Checked on December 28, 2026, the hours on the store's own page.", '<h2>Deals active today</h2>', 'class="lede"', 'See all 1 legal weed stores',
    ]
    const at = order.map((text) => page.indexOf(text))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(page).toContain('destination=1%20Main%20St%2C%20Everett%2C%20WA%2098201')
    expect(page).not.toMatch(/working note|1 AM to 2 AM/)
  })

  it('shows the deals before the sentence about them', () => {
    const deals = [{ type: 'daily', description: '15% off edibles', discountPct: 15, startTime: null, endTime: null, daysValid: ['everyday'] }]
    const page = html({}, undefined, { ...store, deals } as unknown as Dispensary)
    expect(page.indexOf('15% off edibles')).toBeGreaterThan(page.indexOf('<h2>Deals active today</h2>'))
    expect(page.indexOf('class="lede"')).toBeGreaterThan(page.indexOf('15% off edibles'))
  })

  it('never writes "open" or "closed" into the page itself, because the page can be cached', () => {
    const visible = html().replace(/<script[\s\S]*?<\/script>/g, '')
    expect(visible).not.toMatch(/Open until|Closed, opens/)
    expect(html()).toContain('Open until 10 PM') // in the script
  })

  it('shows and publishes only what is known', () => {
    const bare = html({ hours: null, phone: undefined, payment: undefined, parking: undefined, wheelchairAccess: undefined })
    expect(bare).toContain('<p class="open">Hours not checked</p>')
    expect(bare).not.toMatch(/tel:|Usual hours|Payment|own page/)
    expect(ld(bare)).not.toHaveProperty('telephone')
    expect(ld(bare)).not.toHaveProperty('openingHoursSpecification')
    expect(bare).toContain('<title>Store A — Cannabis Deals &amp; Location | Gmas List</title>')
    expect(html()).toContain('<title>Store A — Cannabis Deals, Hours &amp; Location | Gmas List</title>')
  })

  it('drops hours nobody checked for 90 days, and the hours of a store that may have closed', () => {
    const old = html({}, '2026-10-01')
    expect(old).toContain('Hours not checked')
    expect(old).not.toMatch(/Usual hours|Open until/)
    expect(old).toContain('tel:+1-360-555-0100')
    const closed = html({ status: 'unclear' })
    expect(closed).toContain('May have closed: check first')
    expect(ld(closed)).not.toHaveProperty('openingHoursSpecification')
  })

  it('gives machines the same phone and hours as LocalBusiness data, never an offer', () => {
    const data = ld(html())
    expect(data['@type']).toBe('LocalBusiness')
    expect(data.telephone).toBe('+1-360-555-0100')
    expect(data.openingHoursSpecification).toHaveLength(7)
    expect(data.sameAs).toEqual(['https://store-a.test/'])
    expect(JSON.stringify(data)).not.toMatch(/Offer|Product/)
  })

  it("leads to the store's own website, not to its menu on another site", () => {
    expect(html()).toContain('data-id="a" data-name="Store A" href="https://store-a.test/"')
    const own = { ...store, url: 'https://own.test/everett' } as Dispensary
    expect(html({}, undefined, own)).toContain('href="https://own.test/everett"')
    expect(html({ website: undefined })).toContain('href="https://dutchie.com/dispensary/store-a"')
  })

  it('works without the store list', () => {
    const page = renderStoreHtml(store, [], undefined, now)
    expect(page).toContain('>Directions</a>')
    expect(page).toContain('Hours not checked')
    expect(page).not.toMatch(/Checked on|tel:|legal weed stores/)
  })

  it('keeps hostile list text inside the page', () => {
    const page = html({ phone: '1"><script>x()</script>', payment: '<img src=x>', website: 'javascript:x()' })
    expect(page).not.toMatch(/<script>x\(\)|<img src=x>|"javascript:/)
  })
})

describe('old deals (ADR-119)', () => {
  const old = {
    id: 'kushmart-north',
    name: 'KushMart North',
    url: 'https://x.test/',
    address: '6309 Evergreen Way, Everett, WA 98203',
    lastFetchedAt: '2026-10-28T10:22:41.829Z',
    deals: [
      { type: 'daily', description: 'OCTOBER SALE', discountPct: 40, startTime: null, endTime: null, daysValid: ['everyday'] },
    ],
  } as unknown as Dispensary

  it('never lists two-month-old deals as active, and says when they were last checked', () => {
    const html = renderStoreHtml(old, [], undefined, new Date('2026-12-27T01:00:00Z'))
    expect(html).not.toContain('OCTOBER SALE')
    expect(html).not.toContain('active deal')
    expect(html).toContain('last checked on October 28, 2026')
    expect(html).toContain('current deals are not known. Check with the store before you drive.')
  })

  it('lists the same deals while they are inside the expiry', () => {
    const html = renderStoreHtml(old, [], undefined, new Date('2026-10-29T10:00:00Z'))
    expect(html).toContain('OCTOBER SALE')
    expect(html).toContain('has 1 active deal.')
  })
})
