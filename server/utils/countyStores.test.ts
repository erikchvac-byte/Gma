import { describe, it, expect } from 'vitest'
import { closestStores, countyPages, loadTowns, mayBeCloserInKingCounty, storesIn, type Town } from './countyStores.js'
import { loadStoreDirectory } from './storeDirectory.js'

const directory = loadStoreDirectory()
const town = (name: string): Town => {
  const found = loadTowns().find((t) => t.name === name)
  if (!found) throw new Error(name)
  return found
}
const closest = (name: string, count = 1) => closestStores(town(name), directory.stores, count)

describe('towns.json (ADR-139)', () => {
  it('has each town once, in a county of the store list and inside the area', () => {
    const towns = loadTowns()
    expect(new Set(towns.map((t) => `${t.county}/${t.name}`)).size).toBe(towns.length)
    for (const t of towns) {
      expect(directory.counties, t.name).toContain(t.county)
      expect(t.lat > 47.7 && t.lat < 49.01 && t.lng > -122.9 && t.lng < -121.3, t.name).toBe(true)
    }
    for (const county of directory.counties) expect(towns.some((t) => t.county === county)).toBe(true)
  })
})

describe('closestStores (ADR-139)', () => {
  it('finds the store in town, nearest first', () => {
    expect(closest('Granite Falls')[0].store.id).toBe('the-marijuana-mercantile-granite-falls')
    const miles = closest('Everett', 20).map((c) => c.miles)
    expect(miles).toEqual([...miles].sort((a, b) => a - b))
  })

  it('does not look over the water', () => {
    expect(closest('Camano Island', 2)[1].store.county).toBe('Snohomish') // over the bridge
    // Clinton looks at Mukilteo across the strait: the closest store by road is on the island
    expect(closest('Clinton', 4).every((c) => c.store.county === 'Island')).toBe(true)
    expect(closest('Mukilteo', 30).some((c) => c.store.county === 'Island')).toBe(false)
  })

  it('sends Darrington down the road to Arlington, not over the mountains to Granite Falls', () => {
    const [first] = closest('Darrington')
    expect(first.store.city).toBe('Arlington')
    expect(first.miles).toBeGreaterThan(28)
  })

  it('never names a store that is not open yet or may have closed', () => {
    for (const t of loadTowns())
      for (const { store } of closestStores(t, directory.stores, 5)) expect(store.status).toBe('listed')
    expect(directory.stores.some((s) => s.status === 'unclear')).toBe(true)
  })
})

describe('mayBeCloserInKingCounty', () => {
  it('is true only where the county line is closer than the store', () => {
    const check = (name: string) => mayBeCloserInKingCounty(town(name), closest(name)[0].miles)
    expect(['Bothell', 'Brier', 'Maltby', 'Woodway'].filter(check)).toEqual(['Bothell', 'Brier', 'Maltby', 'Woodway'])
    expect(['Everett', 'Lynnwood', 'Index', 'Gold Bar', 'Mount Vernon'].filter(check)).toEqual([])
  })
})

describe('countyPages', () => {
  it('has a path per county, and every store is on exactly one page', () => {
    expect(countyPages().map((c) => c.path).sort()).toEqual(['/stores/island-county', '/stores/skagit-county', '/stores/snohomish-county', '/stores/whatcom-county'])
    const all = directory.counties.flatMap((c) => storesIn(directory, c))
    expect(all).toHaveLength(directory.stores.filter((s) => s.status !== 'not-open-yet').length)
  })
})
