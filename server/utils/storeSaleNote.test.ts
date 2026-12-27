import { describe, it, expect } from 'vitest'
import { saleNoteHtml, salesMissingFromPrices } from './storeSaleNote.js'
import type { Deal, Dispensary } from '../../client/src/types/index.js'

function deal(description: string, providerNote?: string): Deal {
  return {
    type: 'daily',
    description,
    discountPct: null,
    startTime: null,
    endTime: null,
    daysValid: ['everyday'],
    ...(providerNote ? { providerNote } : {}),
  }
}

function store(id: string, deals: Deal[], over: Partial<Dispensary> = {}): Dispensary {
  return {
    id,
    name: `Store ${id}`,
    url: 'https://example.com',
    stale: false,
    lastFetchedAt: '2026-12-27T20:00:00.000Z',
    status: 'ok',
    deals,
    ...over,
  }
}

const ids = (stores: Dispensary[], share?: Record<string, number>) =>
  salesMissingFromPrices(stores, share).map((s) => s.dispensaryId)

describe('salesMissingFromPrices (ADR-126)', () => {
  // the wording the site has really collected from its stores
  it.each([
    ['50% OFF STOREWIDE', undefined],
    ['STOREWIDE 30% OFF', undefined],
    ['50% off Online Orders', undefined],
    ['45% OFF ALL ONLINE ORDERS', undefined],
    ['Join the Joint: Savings for Everyone!', '20% OFF ALL ONLINE ORDERS'],
  ])('finds a whole-store sale in "%s"', (description, note) => {
    expect(ids([store('a', [deal(description, note)])], { a: 0.02 })).toEqual(['a'])
  })

  it.each(['30% off Flower', '20% off all edibles', 'BOGO Pre-Rolls', '10% off select brands'])(
    'ignores a sale on part of the store: "%s"',
    (description) => {
      expect(ids([store('a', [deal(description)])], { a: 0 })).toEqual([])
    },
  )

  it('says nothing about a store whose collected prices carry the sale', () => {
    expect(ids([store('a', [deal('40% off Storewide')])], { a: 0.97 })).toEqual([])
  })

  it('says nothing when it cannot know: no share, or an old deal list', () => {
    const d = [deal('50% OFF STOREWIDE')]
    expect(ids([store('a', d)])).toEqual([])
    expect(ids([store('a', d)], { b: 0 })).toEqual([])
    expect(ids([store('a', d, { stale: true })], { a: 0 })).toEqual([])
    expect(ids([store('a', d, { status: 'stale' })], { a: 0 })).toEqual([])
  })
})

describe('saleNoteHtml', () => {
  const sales = [
    { dispensaryId: 'a', storeName: 'Store A' },
    { dispensaryId: 'b', storeName: 'Store B' },
  ]

  it('is empty when no store on the page has such a sale', () => {
    expect(saleNoteHtml(sales, ['c'], '2026-12-27T10:00:33.000Z')).toBe('')
    expect(saleNoteHtml([], ['a'], '2026-12-27T10:00:33.000Z')).toBe('')
  })

  it('names the stores, the time the prices were checked, and no percentage', () => {
    const html = saleNoteHtml(sales, ['a', 'b', 'b'], '2026-12-27T10:00:33.000Z')
    expect(html).toContain('last checked December 27, 2026 at 2:00 AM')
    expect(html).toContain('<a href="/store/a">Store A</a>, <a href="/store/b">Store B</a>.')
    expect(html).not.toContain('%')
  })

  it('prints no date for prices that were never collected', () => {
    expect(saleNoteHtml(sales, ['a'], new Date(0).toISOString())).toContain('last checked earlier')
  })
})
