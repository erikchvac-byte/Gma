import { describe, it, expect } from 'vitest'
import type { Disparity } from '../types/index.js'
import { companyGap, companyOf, companyRollups, insideCompanyGap, isBetweenCompanies, taxMayDiffer, taxNoteHtml } from './companyGaps.js'

const row = (...stores: [string, number][]): Disparity => {
  const prices = stores.map(([, price]) => price)
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return {
    matchKey: 'k', displayName: 'Product', category: 'Flower', weightGrams: 3.5,
    lowPrice: low, highPrice: high, spread: high - low, spreadPct: (high - low) / low,
    storesCarrying: stores.map(([dispensaryId, price]) => ({ dispensaryId, price, quantityAvailable: null })),
  }
}

describe('companyOf (ADR-140)', () => {
  it('counts stores with one website as one company, and nothing else', () => {
    expect(companyOf('hangar-420-west')).toBe(companyOf('hangar-420-everett'))
    expect(companyOf('2020-solutions-north-bellingham')).toBe(companyOf('2020-solutions-pacific-highway'))
    expect(companyOf('cannazone-bellingham')).toBe(companyOf('cannazone-old-hwy-99'))
    const others = ['kushmart-north', 'kush21-everett-evergreen', 'local-roots-everett-128th', 'evolve-cannabis-bellingham', 'the-joint-everett', 'hangar-420-west']
    expect(new Set(others.map(companyOf)).size).toBe(others.length)
    expect(companyOf('not-in-the-list')).toBe('not-in-the-list')
  })
})

describe('gaps (ADR-140)', () => {
  it('leaves a gap inside one company out of the gaps between companies', () => {
    const chain = row(['hangar-420-west', 10], ['hangar-420-everett', 30])
    expect(isBetweenCompanies(chain)).toBe(false)
    expect(companyGap(chain)).toBeNull()
    expect(insideCompanyGap(chain)?.spread).toBe(20)
  })

  it('takes the widest gap between two companies, not the widest of all', () => {
    const mixed = row(['hangar-420-west', 10], ['hangar-420-everett', 50], ['evolve-cannabis-bellingham', 25])
    const gap = companyGap(mixed)
    expect([gap?.cheapest.dispensaryId, gap?.priciest.dispensaryId]).toEqual(['evolve-cannabis-bellingham', 'hangar-420-everett'])
    expect(gap?.spread).toBe(25)
    expect(insideCompanyGap(mixed)?.spread).toBe(40)
  })

  it('has no gap on a tie', () => {
    expect(companyGap(row(['a', 10], ['b', 10]))).toBeNull()
  })

  it('counts a store as cheapest only against another company', () => {
    const rollups = companyRollups([
      row(['hangar-420-west', 10], ['hangar-420-everett', 30]),
      row(['evolve-cannabis-bellingham', 10], ['hangar-420-west', 30]),
      row(['evolve-cannabis-bellingham', 10], ['hangar-420-west', 10]),
    ])
    expect([rollups.between, rollups.inside, rollups.storeCount]).toEqual([2, 1, 3])
    expect(rollups.byStore).toEqual([
      { dispensaryId: 'evolve-cannabis-bellingham', disparityCount: 2, timesCheapest: 1 },
      { dispensaryId: 'hangar-420-west', disparityCount: 2, timesCheapest: 0 },
    ])
  })
})

describe('tax (ADR-140)', () => {
  it('claims it only for a store whose own page says so', () => {
    const names = new Map([['the-joint-everett', 'The Joint - Everett']])
    expect(taxNoteHtml(['the-joint-everett', 'evolve-cannabis-bellingham'], names)).toContain('The Joint - Everett says its prices include all taxes.')
    expect(taxNoteHtml(['evolve-cannabis-bellingham'])).toContain('no statement from these stores')
    expect(taxNoteHtml([])).toBe('')
  })

  it('marks a gap only when the higher price is the one with tax', () => {
    const gap = (r: Disparity) => companyGap(r)!
    expect(taxMayDiffer(gap(row(['evolve-cannabis-bellingham', 10], ['the-joint-everett', 20])))).toBe(true)
    expect(taxMayDiffer(gap(row(['the-joint-everett', 10], ['evolve-cannabis-bellingham', 20])))).toBe(false)
    expect(taxMayDiffer(gap(row(['evolve-cannabis-bellingham', 10], ['hangar-420-west', 20])))).toBe(false)
  })
})
