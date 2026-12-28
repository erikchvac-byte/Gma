import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import DealFeed from './DealFeed'
import { useDeals } from '../hooks/useDeals'
import type { Dispensary, ListedStore, UserLocation, WeekHours } from '../types'

vi.mock('../hooks/useDeals')
vi.mock('../hooks/usePriceDropPicks', () => ({
  usePriceDropPicks: () => ({ picks: [], storesWithDrops: [], pricesAsOf: null, isLoading: false, error: null }),
}))

const NOW = new Date('2027-01-06T12:00:00-08:00') // a Wednesday
const meta = { lastScraperRun: NOW.toISOString(), gasPrice: 4.1, gasPriceUpdatedAt: NOW.toISOString() }
const day: [string, string] = ['08:00', '22:00']
const hours: WeekHours = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }

// one tenth of a degree north is about 9 miles as the site counts them
const user: UserLocation = { lat: 48, lng: -122, source: 'zip', zip: '98201' }
const listed = (id: string, tenths: number, over: Partial<ListedStore> = {}): ListedStore => ({
  id, name: `Store ${id}`, address: '1 Main St', city: 'Everett', zip: '98201',
  lat: 48 + tenths / 10, lng: -122, hours, ...over,
})
const withDeals = (id: string, tenths: number, over: Partial<Dispensary> = {}): Dispensary => ({
  id, name: `Store ${id}`, url: 'https://example.com/', lat: 48 + tenths / 10, lng: -122,
  stale: false, lastFetchedAt: NOW.toISOString(),
  deals: [{ type: 'daily', description: '20% off flower', discountPct: 20, startTime: null, endTime: null, daysValid: ['everyday'] }],
  ...over,
})
function show(dispensaries: Dispensary[], stores: ListedStore[] | null, location: UserLocation | null = user) {
  vi.mocked(useDeals).mockReturnValue({
    data: { meta, dispensaries, ...(stores && { storeList: { checkedOn: '2026-12-28', counties: ['Island', 'Skagit'], stores } }) },
    isLoading: false,
    error: null,
  })
  render(<DealFeed mpg={null} location={location} />)
}
// every card in page order; short cards marked with *
const cards = () =>
  screen.getAllByRole('listitem').map(
    (li) => (li.querySelector('.gma-storecard') ? '*' : '') + li.querySelector('h2')?.textContent?.replace(/^Store (\w+).*/, '$1'),
  )

describe('DealFeed: short store cards (ADR-137)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('puts deal cards and short cards in one list, nearest first', () => {
    show([withDeals('b', 2), withDeals('d', 4)], [listed('e', 5), listed('a', 1), listed('c', 3)])
    expect(cards()).toEqual(['*a', 'b', '*c', 'd', '*e'])
  })

  it('links both kinds of card to the store page, but no store without one (ADR-143)', () => {
    // b has a page but no deal now, so it stands here as a short card; c is only on the list
    show([withDeals('a', 1), withDeals('b', 2, { deals: [] })], [listed('a', 1, { phone: '360-555-0100' }), listed('b', 2), listed('c', 3)])
    expect(cards()).toEqual(['a', '*b', '*c'])
    const links = [...document.querySelectorAll('a[href^="/store/"]')].map((a) => [a.getAttribute('href'), a.textContent])
    expect(links).toEqual([
      ['/store/a', 'Hours, phone and directions for Store a (opens in new tab)'],
      ['/store/b', 'All hours and deals of Store b (opens in new tab)'],
    ])
  })

  it('never shows a store twice, and shows its hours on the deal card', () => {
    show([withDeals('a', 1)], [listed('a', 1)])
    expect(cards()).toEqual(['a'])
    expect(document.querySelector('.gma-dealcard__open')).toHaveTextContent('Open until 10 PM')
  })

  it('gives a store without a deal right now, or with a failed collection, a short card', () => {
    show([withDeals('a', 1, { deals: [] }), withDeals('b', 2, { stale: true })], [listed('a', 1), listed('b', 2)])
    expect(cards()).toEqual(['*a', '*b'])
    expect(screen.getByText('No active deals right now')).toBeInTheDocument()
  })

  it('without a location: deals first, then the short cards by town, and no miles', () => {
    show(
      [withDeals('z', 9)],
      [listed('c', 1, { city: 'Lynden' }), listed('b', 2, { city: 'Blaine' }), listed('a', 3, { city: 'Lynden' })],
      null,
    )
    expect(cards()).toEqual(['z', '*b', '*a', '*c'])
    expect(document.querySelector('.gma-storecard__miles')).toBeNull()
  })

  it('keeps to the distance slider', () => {
    show([], [listed('near', 1), listed('far', 7)]) // about 9 and 63 miles
    expect(cards()).toEqual(['*near'])
    fireEvent.change(screen.getByRole('slider'), { target: { value: '5' } })
    expect(screen.queryAllByRole('listitem')).toEqual([])
  })

  it('hides the short cards while a type button is pressed', () => {
    show([withDeals('b', 2)], [listed('a', 1)])
    fireEvent.click(screen.getByRole('button', { name: /flower/i }))
    expect(cards()).toEqual(['b'])
    expect(screen.queryByText(/The store list covers/)).toBeNull()
  })

  it('says which counties the list covers, and "about" for a position that is not exact', () => {
    show([], [listed('a', 1, { approximate: true })])
    expect(document.querySelector('.gma-storecard__miles')).toHaveTextContent(/^about 9\.0 mi$/)
    expect(screen.getByText(/^The store list covers/)).toHaveTextContent('covers Island, Skagit counties. Miles are estimates.')
    expect(screen.getByRole('link', { name: 'Skagit' })).toHaveAttribute('href', '/stores/skagit-county')
  })

  it('works as before when there is no list', () => {
    show([withDeals('b', 2)], null)
    expect(cards()).toEqual(['b'])
    expect(document.querySelector('.gma-dealcard__open')).toBeNull()
  })
})
