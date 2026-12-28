import waCentroids from '../data/zipCentroids.wa.json'

// Committed starting point for each of the 605 WA ZIP codes the site knows (ADR-136).
// Miles start from here when a visitor types a ZIP, so the point is where the homes
// are and not the middle of the land: 98274 reaches far into the hills, and its
// middle is 12 miles from a store that is 3 miles from the homes. Three sources,
// all public: HUD's population-weighted points (511 ZIPs), the Census point of the
// town where HUD has none or puts it outside the ZIP (25), and the middle of the
// area where neither exists, mostly tiny ZIPs (69). Per ZIP: docs/zip-starting-points.md.
// WA-only is by design (SPEC non-goal: no national coverage): a non-WA ZIP is "not
// recognized" and resolves to the honest no-location state, never a guess.
const CENTROIDS: Record<string, { lat: number; lng: number }> = waCentroids

export interface Centroid {
  lat: number
  lng: number
}

// Resolve a typed ZIP to a {lat,lng} centroid, or null when it is not a clean
// 5-digit WA ZIP in the table. Tolerates surrounding whitespace and a 5+4
// "98270-1234" form (the ZCTA is keyed on the 5-digit prefix). Never throws.
export function lookupZipCentroid(zip: string): Centroid | null {
  if (typeof zip !== 'string') return null
  const trimmed = zip.trim()
  // accept "98270" or "98270-1234"; reject anything else (letters, short, long)
  const match = /^(\d{5})(?:-\d{4})?$/.exec(trimmed)
  if (match === null) return null
  const entry = CENTROIDS[match[1]]
  return entry ? { lat: entry.lat, lng: entry.lng } : null
}
