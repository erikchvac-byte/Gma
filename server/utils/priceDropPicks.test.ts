import { describe, it, expect } from 'vitest'
import { buildPriceDropPicks, pickAmount, MIN_DROP } from './priceDropPicks.js'
import type { PriceVsOwnMedianRow } from './priceVsOwnMedian.js'
import type { PotencyRange } from '../types/index.js'

type Facts = Parameters<typeof pickAmount>[0]

interface Item {
  id: string
  store?: string
  category?: string
  option?: string
  usual: number
  now: number
  name?: string
  packCount?: number | null
  thc?: PotencyRange | null
  flags?: string[]
}

// Builds the compared rows and the product lookup from a short list.
function picks(items: Item[]) {
  const facts = new Map<string, Facts>()
  const rows = items.map((i): PriceVsOwnMedianRow => {
    const dispensaryId = i.store ?? 'store-a'
    const category = i.category ?? 'Flower'
    facts.set(`${dispensaryId}::${i.id}`, {
      name: i.name ?? i.id,
      category,
      packCount: i.packCount ?? null,
      thc: i.thc ?? null,
      flags: i.flags ?? [],
    })
    return {
      dispensaryId,
      productId: i.id,
      name: i.name ?? i.id,
      category,
      option: i.option ?? '3.5g',
      currentPrice: i.now,
      medianPrice: i.usual,
      pctVsMedian: Math.round(((i.now - i.usual) / i.usual) * 1e4) / 1e4,
      observedDays: 10,
    }
  })
  return buildPriceDropPicks(rows, (r) => facts.get(`${r.dispensaryId}::${r.productId}`))
}
const ids = (items: Item[]) => picks(items).picks.map((p) => p.productId)
const mg = (n: number): PotencyRange => ({ unit: 'MILLIGRAMS', low: n, high: n })

describe('buildPriceDropPicks — Erik’s rules (ADR-131)', () => {
  it('needs a price at least 30% below usual; exactly 30% counts', () => {
    expect(MIN_DROP).toBe(0.3)
    expect(ids([{ id: 'thirty', usual: 50, now: 35 }, { id: 'other', usual: 20, now: 20 }])).toEqual(['thirty'])
    expect(ids([{ id: 'less', usual: 50, now: 35.5 }, { id: 'other', usual: 20, now: 20 }])).toEqual([])
  })

  it('leaves out the cheaper half of its type and size, measured against unmoved products too', () => {
    const shelf = [
      { id: 'top', usual: 60, now: 60 },
      { id: 'upper', usual: 50, now: 50 },
      { id: 'cheap', usual: 20, now: 10 },
    ]
    const report = picks(shelf)
    expect(report.picks).toEqual([])
    expect(report.lowerHalfCount).toBe(1)
    // the same drop on the middle product is in the top half
    expect(ids([shelf[0], { ...shelf[1], now: 25 }, { ...shelf[2], now: 20 }])).toEqual(['upper'])
  })

  it('gives the type to the highest usual price per gram, not the deepest drop or the highest price', () => {
    const items: Item[] = [
      { id: 'gram', option: '1g', usual: 20, now: 14 }, // $20 a gram, 30% down
      { id: 'gram-cheap', option: '1g', usual: 8, now: 8 },
      { id: 'eighth', option: '1/8oz', usual: 50, now: 20 }, // $14.29 a gram, 60% down
      { id: 'eighth-cheap', option: '3.5g', usual: 25, now: 25 },
    ]
    expect(ids(items)).toEqual(['gram'])
  })

  it('treats 1/8oz and 3.5g as one size', () => {
    // alone in its size each would be left out; together the dearer one wins
    expect(
      ids([
        { id: 'a', option: '1/8oz', usual: 50, now: 25 },
        { id: 'b', option: '3.5g', usual: 30, now: 30 },
      ]),
    ).toEqual(['a'])
  })

  it('on a tie, the most dollars saved wins; input order never matters', () => {
    const items: Item[] = [
      { id: 'a', usual: 50, now: 30 },
      { id: 'b', usual: 50, now: 20 },
      { id: 'c', usual: 50, now: 20 },
    ]
    expect(ids(items)).toEqual(['b'])
    expect(ids([...items].reverse())).toEqual(['b'])
  })

  it('leaves out a store’s only product of a type and size', () => {
    const report = picks([{ id: 'alone', usual: 50, now: 20 }])
    expect(report.picks).toEqual([])
    expect(report.onlyOneOfItsSizeCount).toBe(1)
  })

  it('picks at most one per type, in a fixed order, and never compares two stores', () => {
    const type = (category: string, option: string, n: number): Item[] => [
      { id: `${category}-1`, category, option, usual: 40 + n, now: 10 },
      { id: `${category}-2`, category, option, usual: 40, now: 10 },
    ]
    const report = picks([
      ...type('Concentrate', '1g', 1),
      ...type('Vaporizers', '1g', 1),
      ...type('Pre-Rolls', '1g', 1),
      ...type('Flower', '1g', 1),
      { id: 'gummy', category: 'Edible', option: '.1g', usual: 25, now: 10, thc: mg(100) },
      { id: 'gummy-2', category: 'Edible', option: 'N/A', usual: 12, now: 12, thc: mg(100) },
      // a dearer shelf elsewhere changes nothing for store-a
      { id: 'b-1', store: 'store-b', usual: 500, now: 100 },
      { id: 'b-2', store: 'store-b', usual: 400, now: 400 },
      { id: 'grinder', category: 'Accessories', usual: 40, now: 10 },
    ])
    expect(report.picks.map((p) => [p.dispensaryId, p.category, p.productId])).toEqual([
      ['store-a', 'Flower', 'Flower-1'],
      ['store-a', 'Pre-Rolls', 'Pre-Rolls-1'],
      ['store-a', 'Vaporizers', 'Vaporizers-1'],
      ['store-a', 'Concentrate', 'Concentrate-1'],
      ['store-a', 'Edible', 'gummy'],
      ['store-b', 'Flower', 'b-1'],
    ])
  })

  it('publishes no per-gram, THC or posted-sale figure, and no size for edibles', () => {
    const report = picks([
      { id: 'gummy', category: 'Edible', option: '.1g', usual: 25, now: 10, thc: mg(100) },
      { id: 'gummy-2', category: 'Edible', option: '.1g', usual: 12, now: 12, thc: mg(100) },
    ])
    expect(report.picks).toEqual([
      {
        dispensaryId: 'store-a',
        productId: 'gummy',
        name: 'gummy',
        category: 'Edible',
        option: '',
        currentPrice: 10,
        medianPrice: 25,
        pctVsMedian: -0.6,
      },
    ])
  })

  it('holds a product name to the same word list as deal texts (ADR-035); the next one takes its place', () => {
    const shelf: Item[] = [
      { id: 'claim', name: 'Pain Relief OG', usual: 60, now: 30 },
      { id: 'next', name: 'Haze \u{1F525} <b>OG</b>', usual: 50, now: 25 },
      { id: 'cheap', usual: 20, now: 20 },
    ]
    const report = picks(shelf)
    expect(report.blockedNameCount).toBe(1)
    expect(report.picks.map((p) => p.name)).toEqual(['Haze OG'])
  })

  it('names every store with a drop of 1% or more, also when nothing earns a box', () => {
    const report = picks([
      { id: 'small', store: 'small-drop', usual: 100, now: 99 },
      { id: 'tiny', store: 'tiny-drop', usual: 1000, now: 996 },
      { id: 'up', store: 'dearer', usual: 100, now: 120 },
    ])
    expect(report.picks).toEqual([])
    expect(report.storesWithDrops).toEqual(['small-drop'])
  })

  it('gives an empty report for no prices', () => {
    expect(picks([])).toMatchObject({ picks: [], storesWithDrops: [] })
  })
})

describe('pickAmount — a size in doubt is no size', () => {
  const p = (over: Partial<Facts>): Facts => ({
    name: 'Blue Dream',
    category: 'Flower',
    packCount: null,
    thc: null,
    flags: [],
    ...over,
  })

  it.each([
    ['1/8oz', 3.5],
    ['3.5g', 3.5],
    ['1g', 1],
    ['1oz', 28],
  ])('reads %s as %s grams', (option, grams) => {
    expect(pickAmount(p({}), option, 1)).toBe(grams)
  })

  it.each(['weight-mismatch', 'unparseable-weight', 'unparseable-pack', 'unreconciled-pack', 'unverified-pack'])(
    'refuses a product flagged %s',
    (flag) => {
      expect(pickAmount(p({ flags: [flag] }), '1g', 1)).toBeNull()
    },
  )

  it('refuses a size the name contradicts (seen July 30: "2g" flower listed as an eighth)', () => {
    expect(pickAmount(p({ name: 'Platinum Bong Buddies 2g' }), '1/8oz', 1)).toBeNull()
    expect(pickAmount(p({ name: 'Blue Dream 3.5g' }), '1/8oz', 1)).toBe(3.5)
    // 2 joints of half a gram are 1 gram
    expect(pickAmount(p({ name: 'OG 0.5g 2pk', category: 'Pre-Rolls', packCount: 2 }), '1g', 1)).toBe(1)
  })

  it.each(['Twin Pack Haze', 'Haze 2 cones', 'Haze 2 x 0.5g', 'Haze bundle', 'Haze Duo'])('refuses an uncounted pack: %s', (name) => {
    expect(pickAmount(p({ name, category: 'Pre-Rolls', packCount: 1 }), '1g', 1)).toBeNull()
  })

  it('refuses a label without a weight and an unknown type', () => {
    expect(pickAmount(p({}), 'N/A', 1)).toBeNull()
    expect(pickAmount(p({ category: 'Accessories' }), '1g', 1)).toBeNull()
  })

  const edible = (over: Partial<Facts>) => p({ category: 'Edible', name: 'Gummies', thc: mg(100), ...over })
  it('takes an edible by its milligrams of THC, never by the weight on its label', () => {
    expect(pickAmount(edible({}), '85g', 1)).toBe(100)
    expect(pickAmount(edible({ thc: mg(10), name: 'CBN Jellies (250mg CBN/10mg THC)' }), '85g', 1)).toBe(10)
    expect(pickAmount(edible({ name: 'Raspberry Shot [100mg THC + 5mg CBG]' }), '2g', 1)).toBe(100)
    expect(pickAmount(edible({ name: 'CBD 1:1 Jellies 200mg' }), '85g', 1)).toBe(100)
  })
  it.each([
    ['no figure', { thc: null }],
    ['a percentage', { thc: { unit: 'PERCENTAGE', low: 10, high: 10 } }],
    ['a range', { thc: { unit: 'MILLIGRAMS', low: 5, high: 100 } }],
    ['zero', { thc: mg(0) }],
    ['more than a package may hold', { thc: mg(1000) }],
    ['the figure for one piece', { thc: mg(10), name: 'Gummies 10pk 100mg' }],
    ['a name that says another THC figure', { thc: mg(10), name: 'Gummies (100mg THC)' }],
  ])('refuses an edible with %s', (_, over) => {
    expect(pickAmount(edible(over), '.1g', 1)).toBeNull()
  })
  it('refuses an edible sold in several sizes: one THC figure can’t fit them all', () => {
    expect(pickAmount(edible({}), '100mg', 2)).toBeNull()
  })
})
