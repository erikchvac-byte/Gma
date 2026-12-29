export interface Deal {
  type: 'happy_hour' | 'daily'
  description: string
  discountPct: number | null
  startTime: string | null
  endTime: string | null
  daysValid: string[]
  // The provider's special "kind" when it is NOT the default flat `sale` (Dutchie
  // GetSpecialMenuCards.specialType). Currently only `bogo` (buy-one-get-one) is
  // acted on — it renders a distinct BOGO badge instead of a flat "N% off" that
  // would over-state the deal. Omitted for plain sales and non-Dutchie sources.
  specialType?: string
  // Raw provider-authored body text (Dutchie GetSpecialMenuCards.menuDisplayDescription),
  // sanitized like `description` but NOT displayed yet — captured to study how often /
  // what stores populate it before deciding to surface it (investigation 2026-07-02).
  // Omitted when the provider left it empty (the overwhelming majority of cards).
  providerNote?: string
}

// Per-store ingest health (ADR-034 Goal B), derived server-side from
// `lastFetchedAt` relative to now (see server/utils/storeStatus.ts):
//   ok     — ingested within the freshness window
//   stale  — last ingest is older than the window
//   failed — never successfully ingested (missing/malformed timestamp)
// Distinct from the `stale` boolean below, which flags an empty/rejected push
// (ADR-026); `status` reflects ingest recency. Honest Math (ADR-007/009): a
// store that has never ingested must read `failed`, never `ok`.
export type StoreStatus = 'ok' | 'stale' | 'failed'

export interface Dispensary {
  id: string
  name: string
  url: string
  // Real store street address, committed into data.json (sourced from the cited
  // geocodeStores.ts STORE_ADDRESSES map). Additive optional enrichment like
  // `lat`/`lng`/`status` — NOT a visibility gate (ADR-043): rendered only when a
  // non-empty string is present, never fabricated (Honest Math, ADR-007/009).
  address?: string
  // Optional enrichment, NOT a visibility gate (ADR-043). A store renders on its
  // own validity; distance/gas only appear when this is a finite number. The 4
  // seed stores carry a fixed-origin value (ADR-008, retired in Deliverable 2);
  // push-ingested Dutchie stores have none until D2 geocodes them.
  distanceMiles?: number
  // Real store coordinates, populated by the dev-time geocode script
  // (server/scripts/geocodeStores.ts, OpenStreetMap Nominatim) and committed
  // into data.json. Additive optional enrichment like `status` — no consumer
  // reads them yet; deferred #3 (live user-relative distance/sort) and #4
  // (centroid cold-start) are the consumers. Absent until geocoded. (ADR-044)
  lat?: number
  lng?: number
  stale: boolean
  lastFetchedAt: string
  // Always emitted by GET /api/data; optional so pre-Goal-B fixtures/payloads
  // (and the client, which does not yet consume it) remain type-compatible.
  status?: StoreStatus
  deals: Deal[]
}

export interface Meta {
  lastScraperRun: string
  gasPrice: number
  // when the server last got a price
  gasPriceUpdatedAt: string
  // the Monday the price is for, YYYY-MM-DD, as EIA states it. Absent until the server got one (ADR-145)
  gasPriceWeekOf?: string
}

// Resolved user location, persisted in localStorage (`gma_location`) and
// validated at the use site (useLocation) — mirrors the `gma_vehicle_mpg`
// pattern. `source` records how it was set: one-tap device GPS (exact, any
// coords) or a recognized WA ZIP centroid. Distance/gas are computed only when
// a valid location is present (Honest Math, ADR-007/009) — there is no
// fixed-origin fallback (ADR-008/011 retired).
export interface UserLocation {
  lat: number
  lng: number
  source: 'gps' | 'zip'
  // the 5-digit ZIP the user entered (source 'zip' only) so the UI can echo the
  // active area back — makes a wrong/auto-filled ZIP visible. Optional for
  // backward compatibility with already-stored locations.
  zip?: string
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

// Opening and closing time per day, Pacific time, 24-hour "HH:MM"; "24:00" is midnight at the end of
// the day. No store in the list closes after midnight.
export type WeekHours = Record<Weekday, [open: string, close: string]>

// ADR-137: one store of the checked store list, for the short card. Built by the server from
// storeDirectory.json (server/utils/shortCards.ts). A fact nobody could confirm is absent.
export interface ListedStore {
  // same id as the Dispensary when Gmas List also reads this store's deals
  id: string
  name: string
  address: string
  city: string
  zip: string
  lat: number
  lng: number
  // the position is right to the street or neighborhood only, so the miles are shown with "about"
  approximate?: boolean
  // a source says that the store may have closed
  mayBeClosed?: boolean
  phone?: string
  website?: string
  hours: WeekHours | null
  payment?: string
  parking?: string
  wheelchairAccess?: boolean
  entrance?: string
}

export interface StoreList {
  // the day the facts were read, YYYY-MM-DD
  checkedOn: string
  counties: string[]
  stores: ListedStore[]
}

export interface ApiDataResponse {
  meta: Meta
  dispensaries: Dispensary[]
  // absent when the list could not be read; the feed then shows only the deal cards
  storeList?: StoreList
}

// ADR-131 — one product box on a store card. Mirrors server/utils/priceDropPicks.ts `PriceDropPick`;
// the client validates the served envelope into this shape. `pctVsMedian` = (current − median) /
// median, always negative here: how far today's price is below the product's own usual price at that
// store. A store's posted sale percent is not on this row and must never reach the box (Gate 2).
export type PriceDropType = 'Flower' | 'Pre-Rolls' | 'Vaporizers' | 'Concentrate' | 'Edible'

export interface PriceDropPick {
  dispensaryId: string
  productId: string
  name: string
  category: PriceDropType
  // the store's own size label; '' when it says nothing useful (edibles)
  option: string
  currentPrice: number
  medianPrice: number
  pctVsMedian: number
}
