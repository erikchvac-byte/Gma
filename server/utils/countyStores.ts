import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// A runtime import from the client: the county pages must count miles exactly as the cards do, bridges
// included (ADR-138, ADR-139). The other one is openHours.ts, for the hours (storeHours.ts, ADR-143).
// Everything else the server takes from there is types.
import { roadDistanceMiles } from '../../client/src/utils/distance.js'
import { loadStoreDirectory, type DirectoryStore, type StoreDirectory } from './storeDirectory.js'

// Which legal store is closest to each town (ADR-139). Towns are in server/data/towns.json: the point
// the Census gives for the town, with `via` where the straight line follows no road.

export interface Town {
  county: string
  name: string
  lat: number
  lng: number
  /** a point the road to every store passes: Darrington's only paved road out goes to Arlington */
  via?: [lat: number, lng: number]
}

export interface ClosestStore {
  store: DirectoryStore
  miles: number
}

const PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'towns.json')
let cached: Town[] | null = null

export function loadTowns(): Town[] {
  cached ??= (JSON.parse(readFileSync(PATH, 'utf-8')) as { towns: Town[] }).towns
  return cached
}

export const countySlug = (county: string): string => `${county.toLowerCase()}-county`
export const countyPath = (county: string): string => `/stores/${countySlug(county)}`

/** Paths of the county pages, for the sitemap and llms.txt. Empty when the list can't be read. */
export function countyPages(): { county: string; path: string }[] {
  try {
    return loadStoreDirectory().counties.map((county) => ({ county, path: countyPath(county) }))
  } catch (err) {
    console.error('[countyStores] store list not readable:', err)
    return []
  }
}

/** Stores one can go to: not the ones that are not open yet. */
export function storesIn(directory: StoreDirectory, county: string): DirectoryStore[] {
  return directory.stores.filter((s) => s.county === county && s.status !== 'not-open-yet')
}

/** Stores by distance from a town, in all counties: the closest one can be over the county line. */
export function closestStores(town: Town, stores: DirectoryStore[], count: number): ClosestStore[] {
  const [lat, lng] = town.via ?? [town.lat, town.lng]
  const first = town.via ? roadDistanceMiles(town.lat, town.lng, lat, lng) : 0
  return stores
    .filter((s) => s.status === 'listed')
    .map((store) => ({
      store,
      miles: first + roadDistanceMiles(lat, lng, store.position.lat, store.position.lng),
    }))
    .sort((a, b) => a.miles - b.miles || a.store.name.localeCompare(b.store.name))
    .slice(0, count)
}

// The list stops at the King County line. Where that line is closer than the store, a store on the
// other side can be closer still. East of Monroe only US 2 crosses it, far from every town here.
const KING_COUNTY_LINE_LAT = 47.777
const KING_COUNTY_ROADS_LNG = -121.95

export function mayBeCloserInKingCounty(town: Town, closestMiles: number): boolean {
  if (town.county !== 'Snohomish' || town.lng > KING_COUNTY_ROADS_LNG) return false
  if (town.lat <= KING_COUNTY_LINE_LAT) return true
  return roadDistanceMiles(town.lat, town.lng, KING_COUNTY_LINE_LAT, town.lng) < closestMiles
}
