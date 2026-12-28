import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { usePriceDropPicks, selectPicks } from './usePriceDropPicks'

const pick = (over: Record<string, unknown> = {}) => ({
  dispensaryId: 'store-a',
  productId: 'p1',
  name: 'Blue Dream',
  category: 'Flower',
  option: '1/8oz',
  currentPrice: 14,
  medianPrice: 50,
  pctVsMedian: -0.72,
  ...over,
})
const envelope = (picks: unknown[], over: Record<string, unknown> = {}) => ({
  data: { picks, storesWithDrops: ['store-a'] },
  excluded: [],
  coverage: {},
  generatedAt: '2027-01-03T19:00:00.000Z',
  observedThrough: '2027-01-03T18:20:00.000Z',
  ...over,
})
const NONE = { picks: [], storesWithDrops: [], pricesAsOf: null }

describe('selectPicks', () => {
  it('returns the picks, the stores that keep their card, and when the prices were seen', () => {
    expect(selectPicks(envelope([pick()]))).toEqual({
      picks: [pick()],
      storesWithDrops: ['store-a'],
      pricesAsOf: '2027-01-03T18:20:00.000Z',
    })
  })
  it('falls back to the time of the calculation, and to no date for "never calculated"', () => {
    expect(selectPicks(envelope([], { observedThrough: undefined })).pricesAsOf).toBe('2027-01-03T19:00:00.000Z')
    expect(
      selectPicks(envelope([], { observedThrough: undefined, generatedAt: new Date(0).toISOString() })).pricesAsOf,
    ).toBeNull()
  })
  it.each([
    ['no store', { dispensaryId: '' }],
    ['no product id', { productId: undefined }],
    ['no name', { name: ' ' }],
    ['an unknown type', { category: 'Accessories' }],
    ['a type that is really an object method', { category: 'toString' }],
    ['no size field', { option: null }],
    ['a price of zero', { currentPrice: 0 }],
    ['a price that is text', { medianPrice: '50' }],
    ['a price above its usual', { pctVsMedian: 0.2 }],
  ])('drops a pick with %s', (_, over) => {
    expect(selectPicks(envelope([pick(over), pick()])).picks).toEqual([pick()])
  })
  it.each([null, undefined, 'x', [], {}, { data: null }])('gives nothing for %s', (raw) => {
    expect(selectPicks(raw)).toEqual(NONE)
  })
  it('survives the older price-drops file in the same place', () => {
    expect(selectPicks({ data: { rows: [pick()] }, generatedAt: '2027-01-03T19:00:00.000Z' }).picks).toEqual([])
  })
})

describe('usePriceDropPicks', () => {
  afterEach(() => {
    delete (window as { __GMA_DROPS__?: unknown }).__GMA_DROPS__
    vi.restoreAllMocks()
  })

  it('has the picks on the FIRST render from the page itself, with no request (ADR-092)', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    window.__GMA_DROPS__ = envelope([pick()])
    const { result } = renderHook(() => usePriceDropPicks())
    expect(result.current).toMatchObject({ picks: [pick()], storesWithDrops: ['store-a'], isLoading: false })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches them when the page carries none', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => envelope([pick()]) } as Response)
    const { result } = renderHook(() => usePriceDropPicks())
    expect(result.current.picks).toEqual([])
    await waitFor(() => expect(result.current.picks).toEqual([pick()]))
    expect(fetchSpy.mock.calls[0][0]).toBe('/api/value/price-drop-picks')
  })

  it.each([
    ['an error answer', () => Promise.resolve({ ok: false, status: 500 } as Response)],
    ['a broken connection', () => Promise.reject(new Error('down'))],
  ])('shows no boxes after %s', async (_, answer) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(answer)
    const { result } = renderHook(() => usePriceDropPicks())
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current).toMatchObject(NONE)
    expect(result.current.error).not.toBeNull()
  })
})
