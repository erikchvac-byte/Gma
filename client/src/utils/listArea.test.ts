import { describe, it, expect } from 'vitest'
import { mayMissCloserStore } from './listArea'

describe('listArea: where a store outside the list can be closer (ADR-145)', () => {
  it.each<[string, number, number, number]>([
    ['Mount Vernon', 48.42, -122.33, 2],
    ['Anacortes', 48.5, -122.62, 3.5],
    ['Bellingham', 48.75, -122.48, 2],
    ['Everett', 47.98, -122.2, 1],
    ['Oak Harbor', 48.29, -122.64, 2],
    ['Freeland', 48.01, -122.53, 1.5],
    ['Clinton', 47.97, -122.36, 10.7],
    ['Darrington', 48.25, -121.6, 30],
    ['Blaine', 48.99, -122.745, 2],
  ])('%s: the closest store is the closest', (_name, lat, lng, miles) => {
    expect(mayMissCloserStore(lat, lng, miles)).toBe(false)
  })

  it.each<[string, number, number, number]>([
    ['Seattle', 47.61, -122.33, 14],
    ['Bothell, on the county line', 47.79, -122.2, 3],
    ['Friday Harbor', 48.53, -123.01, 30],
    ['Kingston', 47.8, -122.5, 40],
    ['Port Townsend', 48.12, -122.77, 60],
    ['Leavenworth', 47.6, -120.66, 90],
    ['Vancouver', 49.25, -123.1, 40],
    ['Skykomish', 47.71, -121.36, 35],
  ])('%s: only of the list', (_name, lat, lng, miles) => {
    expect(mayMissCloserStore(lat, lng, miles)).toBe(true)
  })
})
