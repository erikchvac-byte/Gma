import { describe, expect, it } from 'vitest'
import { dealsFreshness, pricesFreshness, DEALS_OLD_AFTER_MS, PRICES_OLD_AFTER_MS } from './dataFreshness.js'
import { DEAL_EXPIRY_MS } from './dealExpiry.js'
import type { Dispensary } from '../../client/src/types/index.js'

const NIGHT = new Date('2026-12-27T11:00:00Z') // 3 AM Pacific
const AFTERNOON = new Date('2026-12-27T23:00:00Z') // 3 PM Pacific
const HOUR = 60 * 60 * 1000

const deal = {} as Dispensary['deals'][number]
const store = (id: string, now: Date, hoursOld: number, deals = 1) => ({
  id,
  lastFetchedAt: new Date(now.getTime() - hoursOld * HOUR).toISOString(),
  deals: Array.from({ length: deals }, () => deal),
})

describe('dealsFreshness', () => {
  it('is ok while the stores are checked, and overnight with no deals anywhere', () => {
    expect(dealsFreshness([store('a', NIGHT, 1), store('b', NIGHT, 2)], NIGHT).ok).toBe(true)
    expect(dealsFreshness([store('a', NIGHT, 1, 0), store('b', NIGHT, 2, 0)], NIGHT).ok).toBe(true)
  })

  it('fails when most stores have not been checked, as in the October outage', () => {
    const stores = [store('fresh', NIGHT, 1), ...['a', 'b', 'c'].map((id) => store(id, NIGHT, 13))]
    const report = dealsFreshness(stores, NIGHT)
    expect(report.ok).toBe(false)
    expect(report.message).toContain('3 of 4')
    expect(report.oldStores).toEqual(['a', 'b', 'c'])
  })

  it('names one dead store without failing', () => {
    const report = dealsFreshness([store('dead', NIGHT, 500), store('a', NIGHT, 1), store('b', NIGHT, 1)], NIGHT)
    expect(report.ok).toBe(true)
    expect(report.oldStores).toEqual(['dead'])
  })

  it('leaves out Remedy Tulalip and the stores whose menus are known to be empty', () => {
    const known = [
      store('remedy-tulalip', AFTERNOON, 1500, 9),
      ...['jet-cannabis-everett', 'salish-coast-cannabis', 'the-vault-silvana'].map((id) => store(id, AFTERNOON, 1500, 0)),
    ]
    const report = dealsFreshness([...known, store('a', AFTERNOON, 1)], AFTERNOON)
    expect(report.ok).toBe(true)
    expect(report.oldStores).toEqual([])
  })

  it('fails when no store has a deal in open hours, however fresh the checks are', () => {
    const report = dealsFreshness([store('a', AFTERNOON, 0, 0), store('b', AFTERNOON, 0, 0)], AFTERNOON)
    expect(report.ok).toBe(false)
    expect(report.message).toContain('open hours')
  })

  it('fails on missing or never-collected dates', () => {
    expect(dealsFreshness([], NIGHT).ok).toBe(false)
    expect(dealsFreshness([{ id: 'a', lastFetchedAt: new Date(0).toISOString(), deals: [] }], NIGHT).ok).toBe(false)
    expect(dealsFreshness([{ id: 'a', lastFetchedAt: 'nonsense', deals: [] }], NIGHT).ok).toBe(false)
  })

  it('raises the alarm before the pages drop the deals', () => {
    expect(DEALS_OLD_AFTER_MS).toBeLessThan(DEAL_EXPIRY_MS)
  })
})

describe('pricesFreshness', () => {
  const at = (msOld: number) => new Date(NIGHT.getTime() - msOld).toISOString()

  it('is ok up to the limit and fails past it', () => {
    expect(pricesFreshness([at(PRICES_OLD_AFTER_MS)], NIGHT).ok).toBe(true)
    expect(pricesFreshness([at(PRICES_OLD_AFTER_MS + 1)], NIGHT).ok).toBe(false)
  })

  it('goes by the oldest file', () => {
    const report = pricesFreshness([at(HOUR), at(75 * 24 * HOUR)], NIGHT)
    expect(report.ok).toBe(false)
    expect(report.message).toContain('75 days ago')
  })

  it('fails on the empty fallback, an unreadable date and no files', () => {
    expect(pricesFreshness([new Date(0).toISOString()], NIGHT).ok).toBe(false)
    expect(pricesFreshness(['nonsense'], NIGHT).ok).toBe(false)
    expect(pricesFreshness([], NIGHT).ok).toBe(false)
  })
})
