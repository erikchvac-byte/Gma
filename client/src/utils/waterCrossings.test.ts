import { describe, it, expect } from 'vitest'
import { crossingsBetween } from './waterCrossings'
import { haversineMiles, roadDistanceMiles, ROAD_FACTOR } from './distance'
import { lookupZipCentroid } from './zipCentroids'

type Place = [lat: number, lng: number]
const zip = (code: string): Place => {
  const found = lookupZipCentroid(code)
  if (!found) throw new Error(`no point for ${code}`)
  return [found.lat, found.lng]
}
// store positions from server/data/storeDirectory.json
const FREELAND: Place = [48.01, -122.526]
const OAK_HARBOR: Place = [48.3155, -122.63297]
const CAMANO: Place = [48.24, -122.421]
const MUKILTEO: Place = [47.896, -122.29]
const MOUNT_VERNON: Place = [48.393, -122.335]
const ANACORTES: Place = [48.462, -122.582]

const miles = (a: Place, b: Place) => roadDistanceMiles(...a, ...b)
const straight = (a: Place, b: Place) => haversineMiles(...a, ...b) * ROAD_FACTOR

describe('miles over water (ADR-138)', () => {
  it('goes to Whidbey Island over the Deception Pass bridge, not across the water', () => {
    expect(straight(zip('98275'), FREELAND)).toBeLessThan(17)
    expect(miles(zip('98275'), FREELAND)).toBeGreaterThan(75)
    // the north end is close to the bridge, so little changes there
    expect(miles(zip('98221'), OAK_HARBOR) - straight(zip('98221'), OAK_HARBOR)).toBeLessThan(1)
  })

  it('is the same in both directions', () => {
    for (const [a, b] of [[MUKILTEO, FREELAND], [CAMANO, OAK_HARBOR], [zip('98281'), ANACORTES]] as const)
      expect(miles(a, b)).toBeCloseTo(miles(b, a), 8)
  })

  it('takes both bridges between Camano and Whidbey Island', () => {
    // two islands side by side, no road between them: off one bridge and over the other
    expect(crossingsBetween(...zip('98282'), ...FREELAND)).toHaveLength(2)
    expect(miles(zip('98282'), FREELAND)).toBeGreaterThan(50)
    // the store at the Camano bridge stays close to Stanwood
    expect(miles(zip('98292'), CAMANO)).toBeLessThan(8)
  })

  it('changes nothing on one island or on the mainland', () => {
    for (const [a, b] of [[zip('98236'), FREELAND], [zip('98274'), MOUNT_VERNON], [MUKILTEO, ANACORTES]] as const) {
      expect(crossingsBetween(...a, ...b)).toEqual([])
      expect(miles(a, b)).toBeCloseTo(straight(a, b), 8)
    }
  })

  it('knows which ZIP codes are over the water', () => {
    const over = (codes: string[]) => codes.filter((c) => crossingsBetween(...zip(c), ...MUKILTEO).length > 0)
    const islands = ['98236', '98239', '98249', '98253', '98260', '98277', '98278', '98282', '98262', '98250', '98261', '98281']
    const west = ['98110', '98335', '98346', '98368', '98382']
    expect(over([...islands, ...west])).toEqual([...islands, ...west])
    // shore towns opposite an island
    expect(over(['98275', '98292', '98271', '98257', '98221', '98273', '98226', '98230', '98101', '98407'])).toEqual([])
  })

  it('stays not a number for a broken position', () => {
    expect(roadDistanceMiles(NaN, -122, 48, -122)).toBeNaN()
    expect(crossingsBetween(NaN, NaN, NaN, NaN)).toEqual([])
  })
})
