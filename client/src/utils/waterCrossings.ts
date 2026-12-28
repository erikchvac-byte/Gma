// Places the road only reaches at one point (ADR-138). A straight line from the mainland to Whidbey
// Island runs over open water: Mukilteo to a store in Freeland counted 16 miles, and it is about 86 by
// road the way the site counts. The miles go through these points instead (`roadDistanceMiles`).

type LngLat = readonly [lng: number, lat: number]
type LatLng = readonly [lat: number, lng: number]

interface Area {
  name: string
  // outline; only has to run through the water on the sides that matter
  outline: readonly LngLat[]
  // the points the road passes on the way to the rest of the mainland, first one nearest the area
  exits: readonly LatLng[]
}

// The first area that holds a point counts, so the exact outlines come before the rough ones.
const AREAS: readonly Area[] = [
  {
    // Census county subdivisions of Island County, simplified; read December 28, 2026
    name: 'Whidbey Island',
    outline: [
      [-122.8631, 48.3704], [-122.7713, 48.3699], [-122.7495, 48.3803], [-122.7397, 48.4055],
      [-122.6708, 48.4126], [-122.6552, 48.4047], [-122.5894, 48.4174], [-122.5773, 48.406],
      [-122.5807, 48.3962], [-122.5699, 48.3738], [-122.5396, 48.3409], [-122.4972, 48.3115],
      [-122.4528, 48.2956], [-122.4251, 48.2753], [-122.4741, 48.2733], [-122.5939, 48.2367],
      [-122.5775, 48.1949], [-122.5238, 48.1248], [-122.3892, 48.0472], [-122.3469, 48.0294],
      [-122.3521, 48.0134], [-122.3287, 47.9662], [-122.3333, 47.9332], [-122.3563, 47.8943],
      [-122.412, 47.8506], [-122.4296, 47.8281], [-122.4336, 47.8436], [-122.4729, 47.8805],
      [-122.4996, 47.9279], [-122.5847, 47.9561], [-122.6159, 47.9808], [-122.6313, 48.0029],
      [-122.643, 48.0991], [-122.6524, 48.1207], [-122.6651, 48.129], [-122.7033, 48.1344],
      [-122.832, 48.2077], [-122.8627, 48.2437],
    ],
    exits: [[48.4062, -122.6449]], // Deception Pass bridge
  },
  {
    name: 'Camano Island', // same source
    outline: [
      [-122.5939, 48.2367], [-122.4741, 48.2733], [-122.4251, 48.2753], [-122.393, 48.2374],
      [-122.4156, 48.1966], [-122.4148, 48.1572], [-122.3503, 48.0803], [-122.3394, 48.0495],
      [-122.3469, 48.0294], [-122.3892, 48.0472], [-122.5238, 48.1248], [-122.5775, 48.1949],
    ],
    exits: [[48.24, -122.392]], // State Route 532 at Stanwood
  },
  {
    name: 'Lummi Island',
    outline: [
      [-122.735, 48.765], [-122.705, 48.765], [-122.6755, 48.7262], [-122.645, 48.695],
      [-122.595, 48.635], [-122.64, 48.63], [-122.735, 48.74],
    ],
    exits: [[48.7303, -122.6716]], // no bridge: the ferry landing at Gooseberry Point
  },
  {
    name: 'San Juan Islands',
    outline: [[-123.3, 48.8], [-122.735, 48.8], [-122.735, 48.41], [-123.3, 48.41]],
    exits: [[48.507, -122.679]], // no bridge: the ferry terminal at Anacortes
  },
  {
    name: 'Point Roberts',
    outline: [[-123.15, 49.01], [-123.0, 49.01], [-123.0, 48.96], [-123.15, 48.96]],
    exits: [[49.1, -122.9], [49.0021, -122.7563]], // around Boundary Bay in Canada, to Blaine
  },
  {
    // Kitsap and Olympic Peninsula. Rough on the ocean side, where nothing depends on it.
    name: 'west of Puget Sound',
    outline: [
      [-124.9, 47.25], [-122.56, 47.25], [-122.552, 47.3], [-122.525, 47.36], [-122.525, 47.5],
      [-122.46, 47.56], [-122.44, 47.7], [-122.42, 47.81], [-122.5, 47.93], [-122.6, 47.97],
      [-122.65, 48.1], [-122.72, 48.17], [-123.2, 48.35], [-124.9, 48.5],
    ],
    exits: [[47.269, -122.551]], // Tacoma Narrows bridge
  },
]

function holds(outline: readonly LngLat[], lat: number, lng: number): boolean {
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, yi] = outline[i]
    const [xj, yj] = outline[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const areaOf = (lat: number, lng: number): Area | undefined =>
  AREAS.find((area) => holds(area.outline, lat, lng))

// The points the road passes between two places, in order; none when no water is in the way.
export function crossingsBetween(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): readonly LatLng[] {
  const from = areaOf(aLat, aLng)
  const to = areaOf(bLat, bLng)
  if (from === to) return []
  return [...(from?.exits ?? []), ...[...(to?.exits ?? [])].reverse()]
}
