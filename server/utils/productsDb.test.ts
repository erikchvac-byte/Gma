import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  openProductsDb,
  importProductsFile,
  appendObservations,
  readProductsFile,
  readWindowedObservations,
  countRecords,
  countObservations,
} from './productsDb.js'
import { buildMatchReport } from './crossStoreValue.js'
import { buildDealScopeLinks } from './dealScope.js'
import type { ProductRecord, ProductsFile, ProductObservation } from '../types/index.js'
import type { Dispensary } from '../../client/src/types/index.js'

// ADR-077 Phase 1 substrate tests. The load-bearing claim is that the DB round-trip is
// byte-faithful to the derivation functions' INPUT, so buildMatchReport produces an
// IDENTICAL report whether fed the in-memory ProductsFile or the DB reconstruction. That
// equivalence is what lets the pure functions stay untouched (AC3) and is the AC8 parity gate.

function obs(
  observedAt: string,
  option: string,
  basePrice: number,
  extra: Partial<ProductObservation['options'][number]> = {},
): ProductObservation {
  return {
    observedAt,
    special: extra.specialPrice != null,
    options: [
      {
        option,
        weightGrams: null,
        basePrice,
        specialPrice: null,
        pricePerGram: null,
        pricePerItem: null,
        specialPricePerGram: null,
        specialPricePerItem: null,
        quantityAvailable: null,
        ...extra,
      },
    ],
  }
}

function rec(over: Partial<ProductRecord> & Pick<ProductRecord, 'productId' | 'dispensaryId'>): ProductRecord {
  return {
    name: 'Blue Dream',
    category: 'Flower',
    brand: 'Acme',
    strainType: 'hybrid',
    packCount: null,
    flags: [],
    history: [obs('2026-07-01T00:00:00.000Z', '3.5g', 40)],
    ...over,
  }
}

// A fixture exercising a real disparity (two stores, same 3.5g Flower), an excluded-flag
// record (gate 1), a non-weight category (gate 5), multi-observation history + potency
// (optional JSON round-trip), and fix6 special pricing.
function fixture(): ProductsFile {
  const products: Record<string, ProductRecord> = {}
  const add = (r: ProductRecord) => {
    products[`${r.dispensaryId}::${r.productId}`] = r
  }
  // disparity pair @ 3.5g
  add(rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-01T00:00:00.000Z', '3.5g', 40)] }))
  add(
    rec({
      productId: 'bd',
      dispensaryId: 'store-b',
      // multi-observation history: latest (specialPrice 30) is the one the matcher uses
      thc: { unit: '%', low: 20, high: 24 },
      effects: { relaxed: 3, happy: 2 },
      subcategory: null,
      history: [
        obs('2026-07-01T00:00:00.000Z', '3.5g', 50),
        obs('2026-07-02T00:00:00.000Z', '3.5g', 50, { specialPrice: 30 }),
      ],
    }),
  )
  // excluded flag (gate 1)
  add(rec({ productId: 'flagged', dispensaryId: 'store-a', name: 'Sour D', flags: ['weight-mismatch'] }))
  // non-weight category (gate 5)
  add(rec({ productId: 'gummy', dispensaryId: 'store-a', name: 'Gummies', category: 'Edible' }))
  return { lastUpdated: '2026-07-02T00:00:00.000Z', products }
}

describe('productsDb — import + reconstruction fidelity (ADR-077 AC1/AC2/AC3)', () => {
  it('imports the exact record + observation counts, and is re-runnable (idempotent)', () => {
    const file = fixture()
    const db = openProductsDb(':memory:')

    const c1 = importProductsFile(db, file)
    expect(c1.records).toBe(Object.keys(file.products).length)
    const srcObs = Object.values(file.products).reduce((n, r) => n + r.history.length, 0)
    expect(c1.observations).toBe(srcObs)
    expect(countRecords(db)).toBe(c1.records)
    expect(countObservations(db)).toBe(c1.observations)

    // re-import (drop-and-recreate) yields identical counts — no accumulation
    const c2 = importProductsFile(db, file)
    expect(c2).toEqual(c1)
    expect(countObservations(db)).toBe(srcObs)
  })

  it('reconstructs a ProductsFile that produces a byte-identical MatchReport (parity seam)', () => {
    const file = fixture()
    const db = openProductsDb(':memory:')
    importProductsFile(db, file)

    const fromJson = buildMatchReport(file)
    const fromDb = buildMatchReport(readProductsFile(db))

    expect(fromDb).toEqual(fromJson)
    // the fixture must actually exercise a disparity, else the parity claim is vacuous
    expect(fromJson.disparities.length).toBeGreaterThanOrEqual(1)
    expect(fromJson.excludedFlagCount).toBe(1)
    expect(fromJson.nonComparableCategoryCount).toBe(1)
  })

  it('preserves history order so history.at(-1) is the true latest (fix6 special picked)', () => {
    const file = fixture()
    const db = openProductsDb(':memory:')
    importProductsFile(db, file)
    const reread = readProductsFile(db)
    const storeB = reread.products['store-b::bd']
    expect(storeB.history).toHaveLength(2)
    expect(storeB.history.at(-1)!.observedAt).toBe('2026-07-02T00:00:00.000Z')
    expect(storeB.history.at(-1)!.options[0].specialPrice).toBe(30)
    // the disparity low price is store-b's special (30), not its base (50)
    const d = buildMatchReport(reread).disparities[0]
    expect(d.lowPrice).toBe(30)
    expect(d.highPrice).toBe(40)
  })

  it('round-trips optional potency/effects JSON fields', () => {
    const file = fixture()
    const db = openProductsDb(':memory:')
    importProductsFile(db, file)
    const storeB = readProductsFile(db).products['store-b::bd']
    expect(storeB.thc).toEqual({ unit: '%', low: 20, high: 24 })
    expect(storeB.effects).toEqual({ relaxed: 3, happy: 2 })
  })

  // AC8: "deal-scope buckets still sum to total deals" is only a real regression gate if this
  // is asserted as a test, not just checked by hand during dev (the gap the Acceptance Auditor
  // caught in code review — the MatchReport parity above was covered, this wasn't).
  it('reconstructs a ProductsFile that produces a byte-identical DealScopeReport (parity seam)', () => {
    const file = fixture()
    const db = openProductsDb(':memory:')
    importProductsFile(db, file)

    const dispensaries: Dispensary[] = [
      {
        id: 'store-a',
        name: 'Store A',
        url: 'https://store-a.example.com',
        stale: false,
        lastFetchedAt: '2026-07-02T00:00:00.000Z',
        deals: [
          {
            type: 'daily',
            description: '20% off everything',
            discountPct: 20,
            startTime: null,
            endTime: null,
            daysValid: ['everyday'],
          },
        ],
      },
    ]

    const fromJson = buildDealScopeLinks({ dispensaries }, file)
    const fromDb = buildDealScopeLinks({ dispensaries }, readProductsFile(db))

    expect(fromDb).toEqual(fromJson)
    // the fixture must actually exercise a link, else the parity claim is vacuous
    expect(fromJson.totalDeals).toBe(1)
    expect(fromJson.storewideCount).toBe(1)
    expect(fromJson.links.length).toBeGreaterThanOrEqual(1)
  })
})

describe('productsDb — append-only feed path (ADR-077 AC7)', () => {
  it('appends a new observation and refreshes identity for an existing product', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, fixture())
    const before = countObservations(db)

    const incoming: ProductRecord[] = [
      rec({
        productId: 'bd',
        dispensaryId: 'store-a',
        name: 'Blue Dream (renamed)',
        history: [obs('2026-07-03T00:00:00.000Z', '3.5g', 38)],
      }),
    ]
    const res = appendObservations(db, incoming, '2026-07-03T00:00:00.000Z')
    expect(res.observationsAppended).toBe(1)
    expect(countObservations(db)).toBe(before + 1)

    const reread = readProductsFile(db)
    const p = reread.products['store-a::bd']
    expect(p.name).toBe('Blue Dream (renamed)') // identity refreshed
    expect(p.history.at(-1)!.observedAt).toBe('2026-07-03T00:00:00.000Z') // appended latest
  })

  it('is idempotent — re-appending the same (product, observedAt) is a no-op', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, fixture())
    const incoming: ProductRecord[] = [
      rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-05T00:00:00.000Z', '3.5g', 41)] }),
    ]
    appendObservations(db, incoming, '2026-07-05T00:00:00.000Z')
    const mid = countObservations(db)
    const again = appendObservations(db, incoming, '2026-07-05T00:00:00.000Z')
    expect(again.observationsAppended).toBe(0)
    expect(countObservations(db)).toBe(mid)
  })

  it('a duplicate-day retry with degraded metadata does not clobber previously-good identity', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, fixture())

    // First (successful) run for a new day: good metadata.
    const good: ProductRecord[] = [
      rec({
        productId: 'bd',
        dispensaryId: 'store-a',
        name: 'Blue Dream',
        brand: 'Acme',
        history: [obs('2026-07-06T00:00:00.000Z', '3.5g', 39)],
      }),
    ]
    const first = appendObservations(db, good, '2026-07-06T00:00:00.000Z')
    expect(first.observationsAppended).toBe(1)

    // A retry of the SAME (product, day) — e.g. a re-invoked run after a crash — carrying
    // degraded metadata from a partial page load. The observation insert is a no-op
    // (already recorded), so the degraded name/brand must NOT overwrite the good ones.
    const degraded: ProductRecord[] = [
      rec({
        productId: 'bd',
        dispensaryId: 'store-a',
        name: 'UNKNOWN',
        brand: undefined,
        history: [obs('2026-07-06T00:00:00.000Z', '3.5g', 39)],
      }),
    ]
    const retry = appendObservations(db, degraded, '2026-07-06T00:00:00.000Z')
    expect(retry.observationsAppended).toBe(0)

    const p = readProductsFile(db).products['store-a::bd']
    expect(p.name).toBe('Blue Dream')
    expect(p.brand).toBe('Acme')
  })

  it('adds a wholly new product on append', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, fixture())
    const beforeRecs = countRecords(db)
    appendObservations(
      db,
      [rec({ productId: 'new', dispensaryId: 'store-c', name: 'Gelato', history: [obs('2026-07-04T00:00:00.000Z', '3.5g', 45)] })],
      '2026-07-04T00:00:00.000Z',
    )
    expect(countRecords(db)).toBe(beforeRecs + 1)
    expect(readProductsFile(db).products['store-c::new'].name).toBe('Gelato')
  })
})

describe('productsDb — windowed time-range reader (derivation-2.1 / FR13)', () => {
  it('includes the boundary row exactly at sinceIso and excludes the row before it', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, {
      lastUpdated: '2026-07-03T00:00:00.000Z',
      products: {
        'store-a::bd': rec({
          productId: 'bd',
          dispensaryId: 'store-a',
          history: [
            obs('2026-07-01T00:00:00.000Z', '3.5g', 40), // before window — excluded
            obs('2026-07-02T00:00:00.000Z', '3.5g', 41), // exactly at boundary — included
            obs('2026-07-03T00:00:00.000Z', '3.5g', 42), // after boundary — included
          ],
        }),
      },
    })

    const rows = readWindowedObservations(db, '2026-07-02T00:00:00.000Z')
    expect(rows.map((r) => r.observedAt)).toEqual([
      '2026-07-02T00:00:00.000Z',
      '2026-07-03T00:00:00.000Z',
    ])
    // identity is joined from product; options are parsed from options_json
    expect(rows[0].productId).toBe('bd')
    expect(rows[0].dispensaryId).toBe('store-a')
    expect(rows[0].name).toBe('Blue Dream')
    expect(rows[0].category).toBe('Flower')
    expect(rows[0].options[0].basePrice).toBe(41)
  })

  it('returns rows sorted on read (ORDER BY in the query, not insertion order)', () => {
    const db = openProductsDb(':memory:')
    // Append observations OUT OF calendar order (day 3, day 1, day 2) so insertion order (id) is
    // deliberately NOT chronological — the windowed reader must still return them day-sorted per
    // product because the ORDER BY lives in the SQL. This is the AC-1 sorted-on-read gate.
    importProductsFile(db, { lastUpdated: '', products: {} })
    appendObservations(db, [rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-13T00:00:00.000Z', '3.5g', 43)] })], '2026-07-13T00:00:00.000Z')
    appendObservations(db, [rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-11T00:00:00.000Z', '3.5g', 41)] })], '2026-07-11T00:00:00.000Z')
    appendObservations(db, [rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-12T00:00:00.000Z', '3.5g', 42)] })], '2026-07-12T00:00:00.000Z')

    const rows = readWindowedObservations(db, '2026-07-01T00:00:00.000Z')
    expect(rows.map((r) => r.observedAt)).toEqual([
      '2026-07-11T00:00:00.000Z',
      '2026-07-12T00:00:00.000Z',
      '2026-07-13T00:00:00.000Z',
    ])
  })

  it('groups by product_key then observedAt across multiple products', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, {
      lastUpdated: '',
      products: {
        'store-b::bd': rec({ productId: 'bd', dispensaryId: 'store-b', history: [obs('2026-07-12T00:00:00.000Z', '3.5g', 50)] }),
        'store-a::bd': rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-11T00:00:00.000Z', '3.5g', 40)] }),
      },
    })
    const rows = readWindowedObservations(db, '2026-07-01T00:00:00.000Z')
    // product_key 'store-a::bd' sorts before 'store-b::bd'
    expect(rows.map((r) => r.product_key)).toEqual(['store-a::bd', 'store-b::bd'])
  })

  it('returns an empty array when no observation falls in the window', () => {
    const db = openProductsDb(':memory:')
    importProductsFile(db, {
      lastUpdated: '',
      products: {
        'store-a::bd': rec({ productId: 'bd', dispensaryId: 'store-a', history: [obs('2026-07-01T00:00:00.000Z', '3.5g', 40)] }),
      },
    })
    expect(readWindowedObservations(db, '2026-08-01T00:00:00.000Z')).toEqual([])
  })
})

describe('strength per reading (ADR-148)', () => {
  const thc = (high: number) => ({ unit: '%', low: high, high })
  const append = (db: ReturnType<typeof openProductsDb>, day: string, over: Partial<ProductRecord>) =>
    appendObservations(db, [rec({ productId: 'p', dispensaryId: 's', ...over, history: [obs(`${day}T18:00:00.000Z`, '1g', 10)] })], day)
  const kept = (db: ReturnType<typeof openProductsDb>) =>
    (db.prepare('SELECT potency_json AS p FROM observation ORDER BY id').all() as { p: string | null }[]).map((r) => r.p)

  it('keeps every value, while the product keeps only the newest', () => {
    const db = openProductsDb(':memory:')
    append(db, '2027-01-01', { thc: thc(21), totalTerpenes: 1.5 })
    append(db, '2027-01-02', { thc: thc(24) })
    append(db, '2027-01-03', {})
    expect(kept(db)).toEqual(['{"thc":{"unit":"%","low":21,"high":21},"terpenes":1.5}', '{"thc":{"unit":"%","low":24,"high":24}}', '{}'])
    db.close()
  })

  it('adds the column to a file made before it, leaving its rows as they were', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'pdb-')), 'products.db')
    const old = openProductsDb(file)
    append(old, '2027-01-01', { thc: thc(21) })
    old.exec('ALTER TABLE observation DROP COLUMN potency_json')
    old.close()
    const db = openProductsDb(file)
    append(db, '2027-01-02', { thc: thc(24) })
    expect(kept(db)).toEqual([null, '{"thc":{"unit":"%","low":24,"high":24}}'])
    expect(countObservations(db)).toBe(2)
    db.close()
    rmSync(path.dirname(file), { recursive: true })
  })
})
