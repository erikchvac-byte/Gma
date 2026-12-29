# Architecture — Server (`server/`)

> Part type: **backend** (Node/Express). Quick Scan, 2026-06-21; corrected 2026-12-26 (ADR-123).

## Executive summary

An Express 5 service that (a) serves the public read API `GET /api/data`, (b) serves the built React client in production from the same origin, (c) accepts authenticated deal pushes at `POST /api/ingest`, and (d) renders the crawlable pages (`/about`, `/price-index`, `/compare…`, `/store/<id>`) from committed files. Deals live in one flat file, `data/data.json`, written atomically under an in-process lock. Prices live in `data/derived/*.json`, which the server only reads. On Render the service is **read-only** over that file — the GitHub Actions cron is the sole writer (ADR-034 Goal C). A daily background task refreshes the gas price from the EIA API.

## Technology stack

| Category | Technology | Version | Notes |
|---|---|---|---|
| Language | TypeScript | ^5 | ESM (`"type": "module"`), strict |
| HTTP framework | Express | ^5.0 | path-to-regexp v8 — note SPA-fallback RegExp |
| Scrape HTTP | axios | ^1.0 | to Python scraper + ingest POST |
| HTML parse | cheerio | ^1.0 | Axios+Cheerio stores (e.g. remedy-tulalip), in the deals job only; the web server doesn't load it (ADR-133) |
| Config | dotenv | ^16 | `EIA_API_KEY`, `INGEST_SECRET`, `SCRAPER_URL` |
| Runtime/build | tsx (dev), tsc + copyData.mjs (build) | — | output to `dist/server/index.js` |
| Testing | Vitest + supertest | ^4.1 / ^7 | route + util unit/integration tests |

## Architecture pattern

**Thin route handlers over a flat-file store, with a strict ingestion chokepoint.** All writes funnel through `withDataLock` (serialization) + `atomicWriteJson` (temp-file + rename) so concurrent writers can't corrupt `data.json`. `normalizeDeals` is the single validation gate every write path uses.

`index.ts` bootstrap:

```
process.env.TZ = 'America/Los_Angeles'
app.use(express.json()); crawlerLogger; trailingSlashRedirect
dev: CORS allow http://localhost:5173
GET  /healthz, /status/deals, /status/prices   -> healthzRoute, statusRoute (ADR-122)
GET  /api/data                                 -> dataRoute
POST /api/ingest                               -> ingestRoute
GET  /api/value/*                              -> valueRoute (derived price files)
GET  /about, /price-index, /store/:slug        -> aboutRoute, priceIndexRoute, storeRoute
GET  /stores/:county                           -> countyRoute
GET  /compare, /compare/:category[/:region]    -> compareRoute (also /compare/<region>)
GET  /robots.txt, /sitemap.xml, /llms.txt      -> sitemapRoute
GET  /<IndexNow key>.txt                       -> indexNowKeyRoute (utils/indexNow.ts, ADR-146)
prod: express.static(client/dist) + shellRoute for / and RegExp /^(?!\/api).*/
boot: refreshGasPrice() now, then every 6h
```

The text pages (`/about`, `/price-index`, `/store`, `/stores`, `/compare`) share one light look, `utils/pageStyle.ts`, with the values of the app's `tokens.css` (ADR-144).

## Endpoints

See [API Contracts](./api-contracts.md) for full request/response detail.

- **`GET /api/data`** — reads `data.json`, runs `filterActiveDeals` (drops expired/out-of-window deals at read time), adds the store list for the short cards (`utils/shortCards.ts`, ADR-137), returns `{ meta, dispensaries, storeList? }`. 500 on read/parse failure.
- **`POST /api/ingest`** — fails closed if `INGEST_SECRET` unset (503); constant-time secret check via SHA-256 + `timingSafeEqual` (401); shape-validates `{ stores: [{dispensaryId, deals}] }` (400); applies via `applyIngest` and returns per-store `ok|stale|unknown`.

## Data layer

- **Store:** `data/data.json` — `{ meta: Meta, dispensaries: Dispensary[] }`.
- **Writers:** `applyIngest` (push), `refreshGasPrice` (gas meta). Both wrapped in `withDataLock` + atomic write.
- **Last-known-good semantics:** an empty/invalid scrape never overwrites good deals — the dispensary is just flagged `stale: true`. `meta.lastScraperRun` advances only when something was actually accepted.
- **Prototype-pollution safe:** ingest matches dispensaries by `id` via `.find`, never indexing by a request-supplied key.
- **Ephemeral on Render:** filesystem resets to the committed seed on redeploy; the hourly job keeps that seed fresh by committing it back (ADR-047) and pushes again after each deploy.
- **Prices:** `data/derived/*.json` come from the daily derive run on Erik's PC (`scripts/derive-facts-local.ps1`), which commits and pushes them. See [products-local-sqlite-ingest.md](./products-local-sqlite-ingest.md).

## Scrape pipeline

- `scrapers/index.ts` — registry mapping `storeId -> () => Promise<DealScrapeOutcome>` (ADR-083) and `storeIds` (the **single source of truth** for the CI matrix).
- Per-store scrapers: most stores are one id in `dutchie-stores.ts`; `the-joint-everett`, `jet-cannabis-everett` and `kush21-everett-evergreen` have their own files because their Dutchie name differs. All of these route through `scraperClient.postScrape` → the Python service. `happy-time-mt-vernon` and `starbuds-bellingham` read deals from the store's own site; `remedy-tulalip` uses Axios+Cheerio in-process.
- `scripts/tellSearchEngines.ts` — CLI the daily `tell-search-engines.yml` runs: reads every page of the live site, compares what a reader sees with what was last told (`.github/indexnow.json`) and sends Bing the changed addresses (ADR-146).
- `scripts/ingestRun.ts` — CLI the CI cron runs: scrape one store (`--store <id>`, 90s backstop timeout) → `normalizeDeals` → `POST /api/ingest`. A failed store ends its own job with an error but does not fail the run. `scripts/alertGate.ts` decides that afterwards: no fresh store at all, a store stale for more than 6 hours, or old prices ⇒ red (emailed) run.
- `scripts/printStores.ts` — emits `storeIds` JSON to drive the Actions matrix.

`scraperClient.postScrape` **never throws** — any failure returns `[]`, so a scrape degrades a store to `stale` rather than crashing the run.

## Development workflow

```bash
npm install --prefix server
npm run dev   --prefix server     # tsx watch index.ts (PORT 3001)
npm run build --prefix server     # tsc && node scripts/copyData.mjs
npm run start --prefix server     # node dist/server/index.js
npm run test  --prefix server     # Vitest (+ supertest)

# one-off CI-equivalent run:
INGEST_URL=https://gmaslist.com/api/ingest INGEST_SECRET=… \
  npx tsx scripts/ingestRun.ts --store remedy-tulalip
```

Env vars: `EIA_API_KEY` (gas refresh), `INGEST_SECRET` (ingest auth — fail-closed), `SCRAPER_URL` (Python scraper target; default `http://localhost:8000/scrape`), `NODE_ENV`, `PORT`.

## Testing strategy

Vitest unit tests beside every util and route, plus supertest integration tests for `dataRoute`/`ingestRoute`. Scraper tests use captured fixtures in `scrapers/__fixtures__/`. `ingestRun` is tested via injectable `postFn`/`registry` seams.
