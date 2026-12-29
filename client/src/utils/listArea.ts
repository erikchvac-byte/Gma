import { roadDistanceMiles } from './distance.js'

// The store list covers Snohomish, Skagit, Whatcom and Island County. Near its edges a store that isn't
// on it can be closer, so there the site doesn't say "closest store" without "on this list".

// Where the King County line is closer than the store, a store on the other side can be closer still.
// East of Monroe only US 2 crosses it, far from every town of the list.
const KING_COUNTY_LINE_LAT = 47.777
const KING_COUNTY_ROADS_LNG = -121.95

export function kingCountyMayBeCloser(lat: number, lng: number, closestMiles: number): boolean {
  if (lng > KING_COUNTY_ROADS_LNG) return false
  if (lat <= KING_COUNTY_LINE_LAT) return true
  return roadDistanceMiles(lat, lng, KING_COUNTY_LINE_LAT, lng) < closestMiles
}

// For a visitor's own place, which can be anywhere. The edges are rough on purpose: a place just inside
// that counts as outside only gets the careful words.
export function mayMissCloserStore(lat: number, lng: number, closestMiles: number): boolean {
  return (
    kingCountyMayBeCloser(lat, lng, closestMiles) ||
    lat <= KING_COUNTY_LINE_LAT ||
    lat > 49.0025 || // Canada
    lng > -121 || // over the Cascades
    (lat < 48.8 && lng < -122.73) || // San Juan Islands, Olympic Peninsula; not Blaine
    (lat < 47.93 && lng < -122.42) // Kitsap Peninsula
  )
}
