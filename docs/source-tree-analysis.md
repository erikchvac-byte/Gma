# Source Tree Analysis — gmas list (Happy)

> Quick Scan (pattern-based) on 2026-06-21; corrected 2026-12-26 (ADR-123). Critical directories annotated; not every file listed.

## Top level

```
Happy/
├── client/                 # Part: client — React 19 SPA
├── server/                 # Part: server — Express API + Node scrape pipeline
├── scraper-svc/            # Part: scraper — Python FastAPI stealth scraper
├── design-system/          # Reference: design tokens / guidelines (not deployed)
├── docs/                   # This generated documentation set + runbooks
├── _bmad-output/           # BMad planning artifacts (PRD, UX, epics, stories)
├── investigations/         # Written-up investigations
├── scripts/                # Nightly tasks on Erik's PC (*-local.ps1), their setup, the warning window
├── .github/workflows/      # scrape-ingest.yml (hourly deals), version-check.yml (monthly version test),
│                           # tell-search-engines.yml (tells Bing daily what changed, ADR-146)
├── render.yaml             # Render Blueprint (the live service ignores it, ADR-032)
├── package.json            # root: dev/build/start orchestration via --prefix
├── ADR.md                  # Architecture Decision Record (authoritative)
├── GMAS_LIST_BRIEF.md      # canonical design + legal spec
└── TODO.md
```

## client/ — React 19 SPA

```
client/
├── index.html              # Vite entry HTML
├── vite.config.ts          # Vite + @vitejs/plugin-react + @tailwindcss/vite
├── eslint.config.js        # flat ESLint config
├── tsconfig*.json          # app / node / root TS project refs (strict)
└── src/
    ├── main.tsx            # ★ entry point — mounts <App/>
    ├── App.tsx             # composition root: AgeGate > LocationOnboarding > Header > LocationBar > VehicleBar > DealFeed > Footer + VehicleSelector
    ├── components/         # feature components (DealCard, StoreCard, DealFeed, AgeGate, Header, filters…)
    │   └── ui/             # design-system primitives (Button, Card, Select, RangeSlider…)
    ├── hooks/              # useDeals (fetch /api/data), useVehicleMpg, useLocalStorage, useNow…
    ├── utils/              # gasCost (true-cost math), sortDeals, dealView, dealTime, formatTime…
    ├── constants/          # legal.ts — verbatim WAC 314-55-155 warning strings
    ├── types/              # index.ts — Deal / Dispensary / Meta / ApiDataResponse (shared shape)
    ├── styles/             # tokens.css + components.css (CSS custom properties)
    └── assets/             # static assets
```

**Entry point:** `src/main.tsx`. **Integration point:** `hooks/useDeals.ts` calls `GET /api/data`.

## server/ — Express API + Node scrape pipeline

```
server/
├── index.ts                # ★ entry point — Express app; serves API + (in prod) client build
├── routes/
│   ├── dataRoute.ts        # GET /api/data  — reads data.json, filters active deals
│   ├── ingestRoute.ts      # POST /api/ingest — shared-secret push (sole deals writer)
│   ├── storeRoute.ts       # GET /store/:slug — one page per store (ADR-099)
│   ├── priceIndexRoute.ts  # GET /price-index (ADR-117, ADR-140)
│   ├── countyRoute.ts      # GET /stores/<county> (ADR-139)
│   ├── statusRoute.ts      # GET /status/deals, /status/prices — 503 when data is old (ADR-122)
│   ├── healthzRoute.ts     # GET /healthz
│   ├── aboutRoute.ts       # GET /about — SSR entity/FAQ page + JSON-LD (ADR-078)
│   ├── compareRoute.ts     # GET /compare[/:category][/:region] — SSR price-comparison pages (ADR-079/107)
│   ├── sitemapRoute.ts     # GET /robots.txt, /sitemap.xml, /llms.txt (ADR-080/081)
│   ├── valueRoute.ts       # GET /api/value/* — precomputed derived facts, fail-soft (ADR-077)
│   ├── shellRoute.ts       # SPA shell w/ window.__GMA_DATA__ + __GMA_DROPS__ (ADR-082/092)
│   └── gaSnippet.ts        # GA4 tag snippet for the SSR pages
├── utils/
│   ├── applyIngest.ts      # apply pushed deals to data.json (last-known-good semantics)
│   ├── scraperClient.ts    # ★ HTTP client to Python scraper (POST {SCRAPER_URL}/scrape)
│   ├── refreshGasPrice.ts  # EIA API — WA weekly regular gas price and its week (every 6 hours, ADR-145)
│   ├── companyGaps.ts      # price gaps between companies and inside one, tax note (ADR-140)
│   ├── normalizeDeals.ts   # validation chokepoint for incoming deals
│   ├── filterActiveDeals.ts# strips expired/out-of-window deals on read
│   ├── dataStore.ts        # withDataLock — serializes all data.json writers
│   ├── atomicWrite.ts      # atomicWriteJson — temp-file + rename
│   └── <price facts>       # crossStoreValue, disparityRollups, regionalPriceFloor, priceVsOwnMedian, priceDropPicks, … (run by deriveFactsRun)
├── scrapers/               # per-store scrapers + registry (index.ts = matrix source of truth)
│   ├── index.ts            # scrapers registry + storeIds
│   ├── remedy-tulalip.ts   # Axios+Cheerio (in-process, no Python needed)
│   ├── dutchie-stores.ts   # most stores: one id each (deals and prices)
│   ├── weedmaps-stores.ts  # stores priced only through Weedmaps (refused since about 2026-08-01)
│   ├── <5 more store files># stores that need their own code
│   ├── _template.ts        # scaffold for new stores
│   └── __fixtures__/       # captured HTML/JSON for scraper tests
├── scripts/
│   ├── ingestRun.ts        # ★ CLI run by GitHub Actions: scrape one store -> POST /api/ingest
│   ├── printStores.ts      # emits storeIds JSON for the CI matrix
│   ├── alertGate.ts        # decides whether the hourly run turns red
│   ├── commitBackSeed.ts   # writes the fresh deals back to data.json
│   ├── scrapeProductsRun.ts / scrapeWeedmapsRun.ts  # daily prices -> products.db (the Weedmaps task is off, ADR-135)
│   ├── deriveFactsRun.ts   # products.db -> data/derived/*.json
│   ├── keepHistoryRun.ts   # deals, gas price, state sales -> products.db (ADR-148)
│   ├── copyPricesRun.ts    # products.db -> a checked copy in Erik's Google Drive (ADR-147)
│   ├── <others>            # link check, citation, Reddit and mention tools
│   └── copyData.mjs        # build step: copy data/ into dist/
├── types/index.ts          # DealScrapeOutcome / IngestEntry / IngestResult / product types (server-only contracts)
└── data/
    ├── data.json           # ★ flat-file deals store (committed seed; ephemeral on Render)
    └── derived/            # precomputed price facts, read by the pages and /api/value/* (ADR-077)
```

**Entry point:** `index.ts` (compiled to `dist/server/index.js`). **Integration points:** serves the client; reads/writes `data.json`; calls the Python scraper.

## scraper-svc/ — Python stealth scraper

```
scraper-svc/
├── requirements.txt        # playwright 1.66.1 (pinned with Ubuntu, ADR-150), fastapi, curl-cffi, cloudscraper
├── api/
│   └── server.py           # ★ FastAPI app: GET /health, POST /discover, POST /scrape (3 tiers)
└── scraper/
    ├── browser.py          # BrowserManager — Playwright + stealth lifecycle
    ├── fetcher.py          # tls_fetch (curl-cffi) / cloudflare_fetch (cloudscraper)
    ├── interceptor.py      # NetworkInterceptor — captures Dutchie GraphQL responses
    └── models.py           # ScrapeRequest / ScrapeResponse / InterceptedPayload (pydantic)
```

**Entry point:** `api/server.py` (`uvicorn api.server:app`). Booted in the Actions job (deals) and by the nightly task on Erik's PC (prices); reachable at `SCRAPER_URL`.

## Critical-folder summary

| Folder | Purpose |
|---|---|
| `client/src/components` | User-facing UI; `ui/` holds reusable design-system primitives |
| `client/src/utils/gasCost.ts` | Gas cost of the round trip; `extraTrip.ts` the comparison with the closest store (ADR-145) |
| `server/routes` | HTTP endpoints: `/api/data` + `/api/ingest`, the SSR SEO surfaces (`/about`, `/compare`, `/price-index`, `/store/<id>`, `/stores/<county>`), the status pages, `robots.txt`/`sitemap.xml`/`llms.txt`, and the `/api/value/*` derived-fact routes |
| `server/scrapers` | Per-store scrapers; `index.ts` is the single source of truth for the CI matrix |
| `server/scripts/ingestRun.ts` | The CI scrape-and-push entry the cron invokes |
| `server/data/data.json` | Deals |
| `server/data/storeDirectory.json` | Every store in four counties: address, position, hours; changed by hand, shown on the cards, the county pages and the store pages (ADR-136, ADR-137, ADR-139, ADR-143) |
| `server/data/towns.json` | The towns on the county pages; changed by hand (ADR-139) |
| `client/src/data/zipCentroids.wa.json` | Where the miles start for each ZIP code ([zip-starting-points.md](./zip-starting-points.md)) |
| `server/data/derived/` | Prices, calculated nightly on Erik's PC |
| `scraper-svc/api/server.py` | Stealth scrape endpoints for Dutchie menus |
| `.github/workflows/scrape-ingest.yml` | Hourly data-refresh pipeline |
