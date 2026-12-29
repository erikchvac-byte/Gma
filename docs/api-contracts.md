# API Contracts — gmas list (Happy)

> Quick Scan, 2026-06-21; corrected 2026-12-26 (ADR-123). Two services expose HTTP: the **Express server** (public) and the **Python scraper** (internal/CI-only).

---

## Express server (`server/`)

Base URL (prod): `https://gmaslist.com`. Local: `http://localhost:3001`.

### `GET /api/data` — public read

Returns the current deal feed. Reads `data/data.json` and strips expired/out-of-window deals via `filterActiveDeals` at read time.

**Response `200`** (`ApiDataResponse`):

```json
{
  "meta": {
    "lastScraperRun": "2026-06-18T19:14:00.000Z",
    "gasPrice": 5.343,
    "gasPriceUpdatedAt": "2026-06-17T12:00:00.000Z",
    "gasPriceWeekOf": "2026-06-15"
  },
  "dispensaries": [
    {
      "id": "remedy-tulalip",
      "name": "Remedy Tulalip",
      "url": "https://…",
      "address": "9226 34th Avenue NE, Tulalip, WA 98271",
      "distanceMiles": 4.2,
      "stale": false,
      "lastFetchedAt": "2026-06-18T19:14:00.000Z",
      "deals": [
        {
          "type": "daily",
          "description": "20% off edibles",
          "discountPct": 20,
          "startTime": null,
          "endTime": null,
          "daysValid": ["everyday"]
        }
      ]
    }
  ],
  "storeList": {
    "checkedOn": "2026-12-28",
    "counties": ["Island", "Skagit", "Snohomish", "Whatcom"],
    "stores": [
      {
        "id": "example-store",
        "name": "Example Store",
        "address": "1 Main St",
        "city": "Everett",
        "zip": "98201",
        "lat": 47.98,
        "lng": -122.2,
        "hours": null
      }
    ]
  }
}
```

`storeList` is every store in the four counties, for the short cards (ADR-137). `hours` is null or a pair of times per day (`"mon": ["08:00", "22:00"]`). Optional per store: `approximate`, `mayBeClosed`, `phone`, `website`, `payment`, `parking`, `wheelchairAccess`, `entrance`. The whole field is absent when the list can't be read.

**Errors:** `500` `{ "error": "Internal server error", "code": "SERVER_ERROR" }` on read/parse failure.

---

### `POST /api/ingest` — authenticated deal push (sole data writer)

Used by the GitHub Actions cron (`scripts/ingestRun.ts`). Not for public use.

**Headers:** `content-type: application/json`, `x-ingest-secret: <INGEST_SECRET>`.

**Body:**

```json
{
  "stores": [
    { "dispensaryId": "the-joint-everett", "deals": [ /* Deal[] */ ], "confirmedEmpty": false }
  ]
}
```

`confirmedEmpty` is optional: `true` only when the menu proves that the store has no deals (ADR-083). `daysValid` holds `everyday` or full lowercase day names (`monday`).

**Response `200`:**

```json
{ "results": { "the-joint-everett": "ok" } }
```

Per-store result is one of:
- `ok` — deals normalized & applied; dispensary marked fresh (`stale:false`).
- `empty` — confirmed-empty scrape: the store provably has no deals; it clears cleanly and advances freshness instead of being flagged stale (ADR-083).
- `stale` — empty/invalid deals; good data kept, dispensary flagged `stale:true`.
- `unknown` — no dispensary with that `id` in `data.json` (nothing written).

**Errors:**

| Status | Code | Condition |
|---|---|---|
| `503` | `INGEST_DISABLED` | `INGEST_SECRET` not configured (fail closed) |
| `401` | `UNAUTHORIZED` | missing/incorrect `x-ingest-secret` (constant-time check) |
| `400` | `BAD_REQUEST` | `stores` missing/empty or any entry lacks `dispensaryId:string` + `deals:array` |
| `500` | `SERVER_ERROR` | unexpected failure |

**Security notes:** secret compared via SHA-256 digest + `timingSafeEqual` (no length or content timing leak). Dispensaries matched by `.find(d => d.id === …)` — never index by a request-supplied key (prototype-pollution safe).

---

## Other Express routes (added after this Quick Scan)

Beyond the two endpoints above, the server serves the SEO / AI-crawler surfaces and the derivation engine's precomputed value facts (all shipped after 2026-06-21):

**Public, server-rendered (crawlable):**
- `GET /about` — entity / FAQ page with Service/FAQPage/WebSite/Organization JSON-LD (ADR-078).
- `GET /compare`, `GET /compare/:category`, `GET /compare/:region` and `GET /compare/:category/:region` — cross-store price-comparison pages with `Dataset` JSON-LD, rendered from the derived facts (ADR-079/107). Store names link to `/store/:slug` (ADR-141).
- `GET /price-index` — WA Cannabis Price Index (ADR-117), gaps between different companies first (ADR-140).
- `GET /stores/:county` — every legal store in one county and the closest one to each town: `island-county`, `skagit-county`, `snohomish-county`, `whatcom-county` (ADR-139).
- `GET /store/:slug` — one page per store: open or not, address, directions, phone and hours from the checked store list, then its deals, with `LocalBusiness` JSON-LD (ADR-099/100/143).
- `GET /robots.txt`, `GET /sitemap.xml`, `GET /llms.txt` — crawler policy + sitemap + llms manifest (ADR-080/081).
- `GET /<key>.txt` — the public IndexNow key, by which Bing checks that a message is from this site (ADR-146).
- The SPA shell route injects `window.__GMA_DATA__` (deal feed) and `window.__GMA_DROPS__` (the picks for the product boxes, ADR-131) so the client hydrates without a boot fetch (ADR-082/092).

**For monitors:**
- `GET /status/deals`, `GET /status/prices` — 200 while the data is current, 503 when it is old; body `{ ok, message, asOf, ageHours }` (ADR-122).
- `GET /healthz` — the server is up; says nothing about the data (ADR-098).

**Private / internal — read precomputed derived JSON, fail-soft to an empty honesty envelope (never a 500, never a read of the raw dataset; ADR-077):**
- `GET /api/value/disparities` — same-SKU cross-store price disparities.
- `GET /api/value/disparity-rollups` — rollups over the disparities (by category / by store). No caller in this repo.
- `GET /api/value/regional-price-floor` — lowest price per product in each area (ADR-086/107).
- `GET /api/value/price-vs-own-median` — the flagship "real price drop" fact (a SKU below its OWN rolling median). No caller in this repo since ADR-131; the `/store/<id>` pages read the same file directly on the server.
- `GET /api/value/price-drop-picks` — the product boxes on the store cards: at most one product per type and store, and the stores with any drop of 1% or more (ADR-131).
- `GET /api/value/deal-scope` — deal → SKU scope-bridge report (ADR-070). No caller in this repo.

---

## Python scraper (`scraper-svc/`) — internal only

Base URL: `http://127.0.0.1:8000` (booted in the Actions job for deals and on Erik's PC for prices). **Never exposed publicly.**

### `GET /health`
`200` → `{ "status": "ok" }`. Polled before scraping.

### `POST /scrape`
Unified scrape. Body (`ScrapeRequest`):

```json
{
  "url": "https://dutchie.com/embedded-menu/…",
  "intercept_pattern": "dutchie\\.com",
  "wait_for_pattern": "…",
  "tier": "browser",
  "headless": true,
  "timeout": 45000
}
```

`tier`: `browser` (Playwright+stealth+interception, default), `tls` (curl-cffi), `cloudflare` (cloudscraper).

**Response `200`** (`ScrapeResponse`):

```json
{
  "request_url": "…",
  "tier_used": "browser+stealth",
  "success": true,
  "duration_ms": 1234.5,
  "intercepted": [{ "url": "…", "status": 200, "data": { } }],
  "raw_html": null
}
```

**Errors:** `502` with `detail` on any scrape failure.

### `POST /discover` — debug
Loads the page and returns every URL that fired a network response (`{ duration_ms, urls: [{status,url}] }`). Use to find the real menu API pattern before `/scrape`.

---

## Consumer contracts (the Node `scraperClient`)

`server/utils/scraperClient.ts` wraps `POST /scrape` and **never throws**: on service-down / non-2xx / `success:false` / timeout it returns `[]`, degrading the store to `stale`. Target URL read per-call from `SCRAPER_URL` (default `http://localhost:8000/scrape`).
