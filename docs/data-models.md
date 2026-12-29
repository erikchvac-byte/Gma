# Data Models — gmas list (Happy)

> Quick Scan, 2026-06-21; corrected 2026-12-26 (ADR-123). The site has **no database** — deals are a single flat file (`server/data/data.json`). The canonical shapes are defined once in `client/src/types/index.ts` and imported by the server.

## Storage

| Aspect | Detail |
|---|---|
| Store | `server/data/data.json` (committed seed) |
| Shape | `ApiDataResponse = { meta, dispensaries }` |
| Writes | atomic (`atomicWriteJson` = temp-file + rename) under an in-process lock (`withDataLock`) |
| Validation gate | `normalizeDeals` on every write path; `filterActiveDeals` / `normalizeDispensaries` on read |
| Durability | ephemeral on Render (resets to seed on redeploy; the hourly job commits a fresh seed, ADR-047) |

> **Separate substrate (ADR-077):** the derivation engine's product-pricing data lives in a local SQLite DB on the home machine (not in git, not on Render). The home runner precomputes small derived-fact JSON files into `server/data/derived/` (the picks for the product boxes included, ADR-131) that Render reads for the home page, the price pages and `/api/value/*` (fail-soft to empty). This is distinct from the `data.json` deals store modeled here. See [products-local-sqlite-ingest.md](./products-local-sqlite-ingest.md).

## Core entities

### `Deal`
The atomic unit — one promotion at one dispensary.

| Field | Type | Notes |
|---|---|---|
| `type` | `'happy_hour' \| 'daily'` | `happy_hour` is deferred in prod (ADR-030) |
| `description` | `string` | sanitized free text |
| `discountPct` | `number \| null` | percent off; null when not a simple % |
| `startTime` | `string \| null` | window start (happy_hour) |
| `endTime` | `string \| null` | window end |
| `daysValid` | `string[]` | `everyday` or full lowercase day names (`monday`) |

### `Dispensary`
A store and its deals + freshness/location metadata.

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | stable key; matches the scraper registry id |
| `name` | `string` | display name |
| `url` | `string` | source menu URL |
| `address` | `string` (optional) | street address; rendered top-right on the card. Additive enrichment, NOT a visibility gate (ADR-043) — a bad/absent address never hides the store |
| `distanceMiles` | `number` (optional) | user-relative distance, set at read time by `applyUserDistance` = haversine(user, store) × 1.3, over the bridges where water is in between (ADR-057, ADR-138, retired the fixed-origin value of ADR-008/011); drives gas math. No location → stripped → no pill/gas. Any value in `data.json` is ignored (replaced/stripped on render) |
| `lat` / `lng` | `number` (optional) | committed real coords (ADR-044); consumed by `applyUserDistance` (ADR-057). `normalizeDispensaries` strips a non-finite value but keeps the store |
| `stale` | `boolean` | true when the last scrape failed/was empty (good data kept) |
| `lastFetchedAt` | `string` | ISO timestamp of last successful fetch |
| `status` | `'ok' \| 'stale' \| 'failed'` (optional) | per-store ingest recency (ADR-034 Goal B) |
| `deals` | `Deal[]` | active deals (read path filters expired) |

### `Meta`
Feed-level metadata used for the gas cost and freshness.

| Field | Type | Notes |
|---|---|---|
| `lastScraperRun` | `string` | ISO; advances only when a real deal push is accepted |
| `gasPrice` | `number` | $/gal — EIA WA weekly regular (`refreshGasPrice`) |
| `gasPriceUpdatedAt` | `string` | ISO of last gas refresh |
| `gasPriceWeekOf` | `string` (optional) | Monday the price is for, as EIA states it (ADR-145). Older than 30 days → no gas anywhere (`currentGasPrice`) |

### `ApiDataResponse`
`{ meta: Meta, dispensaries: Dispensary[], storeList?: StoreList }` — the `GET /api/data` payload. `StoreList` is `{ checkedOn, counties, stores: ListedStore[] }`, added at read time from the store list below (`server/utils/shortCards.ts`, ADR-137); `data.json` doesn't hold it.

## Server-only contracts (`server/types/index.ts`)

| Type | Shape | Purpose |
|---|---|---|
| `DealScrapeOutcome` | `{ deals: Deal[], confirmedEmpty: boolean }` | a single scraper's output (ADR-083) |
| `IngestEntry` | `{ dispensaryId: string, deals: Deal[], confirmedEmpty?: boolean }` | one store in a `POST /api/ingest` batch |
| `IngestResult` | `'ok' \| 'empty' \| 'stale' \| 'unknown'` | per-store ingest outcome (`empty` = confirmed-empty scrape, ADR-083) |

## Derived values (not stored)

The gas cost of the drive is computed client-side, never persisted. It is shown beside the deal; no price total is calculated:

```
driveCost = distanceMiles * 2 * (gasPrice / mpg)   // client/src/utils/gasCost.ts
```

`gasPrice` comes from `Meta`; `mpg` comes ONLY from the user: a kind of car with its typical MPG (`utils/carTypes.ts`, ADR-145; electric has none), or their vehicle, picked from fueleconomy.gov's list or typed while that list doesn't answer (`useVehicleMpg`, persisted in `localStorage`). The hardcoded national-average fallback was removed (ADR-003/013 retired) — with no vehicle selected there is no `mpg`, so no gas figure is shown (distance still shows). Gas needs BOTH a distance and a vehicle.

Against the closest store (`client/src/utils/extraTrip.ts`, ADR-145): `miles - closestMiles` in whole miles, and the difference of the two gas costs. The county pages use the same functions with 25 MPG.

## Store list (`server/data/storeDirectory.json`, ADR-136)

Every licensed or tribal store in Island, Skagit, Snohomish and Whatcom counties, on the site or not. Type: `DirectoryStore` in `server/utils/storeDirectory.ts`. Changed by hand. The short store cards and the "Open until" line show it (ADR-137). Set `checkedOn` when the hours are checked again: after 90 days they are no longer shown. `hours` is null where the store's own page doesn't give them. `hoursElsewhere` is what a listing site says and must not be shown as the store's hours. `position.precision` is `address` or `approximate`. Stores with the same `website` count as one company on the price pages (ADR-140). `pricesIncludeTax` with `pricesIncludeTaxSource` stands only where the store's own page says it; missing means not known.

## Towns (`server/data/towns.json`, ADR-139)

The towns on the county pages: `county`, `name`, `lat`, `lng` (the Census point of the town) and, where the straight line follows no road, `via`, a point that the road passes. Type: `Town` in `server/utils/countyStores.ts`. Changed by hand.

## Relationships

```
ApiDataResponse
 ├── meta: Meta            (1)
 ├── dispensaries: [       (0..n)
 │     Dispensary
 │      └── deals: [Deal]  (0..n)
 │   ]
 └── storeList             (0..1, from storeDirectory.json)
       └── stores: [ListedStore]  (0..n, same id as the Dispensary where there is one)
```

No foreign keys, no migrations — schema evolution is a TypeScript type change plus a `data.json` reshape (no ORM/migration tooling).
