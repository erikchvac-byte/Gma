# Baseline: how gmaslist.com works today

Written December 26, 2026, from the code, the data files, the live site and the logs on Q. It replaces the June overview.

- **Live version:** commit `27711e3`, published December 26 at 8:05 PM Pacific.
- **On top of it:** the removals and document fixes in ADR-123 (section 6), and four store pages taken down in ADR-124 (section 3).
- **Price counts:** the counts in section 4 wait for the 3:00 AM calculation on December 27. Until then the table shows the live counts and a preview.

## 1. The short version

The site has two separate sets of data.

| | Deals | Prices |
|---|---|---|
| What it is | Each store's current specials | Every product and price on each store's menu |
| Collected by | A job on GitHub, every hour | A task on Q, every night |
| Kept in | `server/data/data.json` | `products.db` on Q only; the results go to `server/data/derived/` |
| Pages that use it | Home, store pages | Price index, all compare pages, price drops on home and store pages |
| Works when Q is off | Yes | The pages stay up with the last prices |

14 stores are on the site, all with both deals and prices. Four more were taken off because their menus can't be read (section 3).

Weedmaps has refused our requests since about August 1. No Weedmaps price is on any page today.

## 2. Pages

All pages come from one web server on Render (`server/index.ts`). The code for each page is in `server/routes/`.

| Page | What a visitor sees | Code | Data |
|---|---|---|---|
| `/` | Stores with today's deals, nearest first once a location is set. Gas cost shows only with a location and a vehicle. | `client/`, `shellRoute.ts` | Deals, `price-vs-own-median.json` |
| `/store/<name>` (14) | One store: address, deals, real price drops, links to its area | `storeRoute.ts` | Deals, `price-vs-own-median.json`, `regional-price-floor.json` |
| `/price-index` | Widest price gaps, gaps by product type, cheapest stores, areas | `priceIndexRoute.ts` | `disparities.json`, `disparity-rollups.json`, `regional-price-floor.json` |
| `/compare` | Summary of price gaps, links to the pages below | `compareRoute.ts` | `disparity-rollups.json`, `disparities.json` |
| `/compare/<type>` (4) | Same product at different stores: concentrate, flower, pre-rolls, vaporizers | `compareRoute.ts` | `disparities.json` |
| `/compare/<area>` (3) | Lowest prices in Bellingham, Everett, Mount Vernon | `compareRoute.ts` | `regional-price-floor.json` |
| `/compare/<type>/<area>` (12) | Both combined | `compareRoute.ts` | `regional-price-floor.json` |
| `/about` | What the site is, questions and answers | `aboutRoute.ts` | Fixed text |
| `/sitemap.xml`, `/robots.txt`, `/llms.txt` | For search engines and AI crawlers. The sitemap lists 37 pages. | `sitemapRoute.ts` | Store list, price files |
| `/status/deals`, `/status/prices` | OK while the data is current, an error when it is old. For an outside monitor. | `statusRoute.ts` | Both sets |
| `/healthz` | Says only that the server is up | `healthzRoute.ts` | None |

A deal older than 24 hours is not shown. The store then reads "No current deals".

Addresses that only programs use:

- `/api/data` (home page) and `/api/ingest` (the GitHub job sends deals here, with a secret).
- `/api/value/price-vs-own-median` (home page), `/api/value/disparities` and `/api/value/regional-price-floor` (the hourly job checks that prices are fresh).
- `/api/value/deal-scope` and `/api/value/disparity-rollups`: nothing in this project calls them.

## 3. Stores

Deals as shown on the live site at 8:03 PM, products from the 6:43 PM collection, both December 26. In total 18,770 products.

| Store | Deals | Products | Note |
|---|---|---|---|
| Kush21 Everett | 3 | 2,116 | |
| The Joint, Everett | 1 | 9 | Very low. It listed far more before October. Check again after the night run. |
| Lidz Cannabis, Everett North | 3 | 1,097 | Was KushMart North. The code still uses the name `kushmart-north`. |
| Local Roots, Everett (128th) | 8 | 2,000 | |
| Hangar 420, Machias | 1 | 1,554 | In Snohomish. The code still uses the name `hangar-420-everett`. |
| Hangar 420 West | 1 | 1,559 | |
| Happy Time, Mount Vernon | 2 | 626 | Deals come from its own site |
| CannaZone, Old Hwy 99 | 1 | 1,614 | |
| Sweet Relief, Mount Vernon | 1 | 120 | Collected, but in no price comparison in the preview |
| Evolve, Bellingham | 1 | 43 | Very low. Check again after the night run. |
| CannaZone, Bellingham | 2 | 2,290 | |
| 2020 Solutions, North Bellingham | 6 | 2,246 | |
| 2020 Solutions, Pacific Highway | 3 | 2,480 | See the price question in section 4 |
| Starbuds, Bellingham | 1 | 1,016 | Deals come from its own site |

**Taken off the site (4).** Erik decided this on December 26. Their pages answer "not found", and no page, sitemap or store count includes them. One exception: nine price pages name Jet Cannabis or Salish Coast until the next price calculation.

| Store | Why it can't be read |
|---|---|
| Jet Cannabis | Its Dutchie menu is empty |
| Salish Coast Cannabis | Same |
| The Vault, Silvana | Same |
| Remedy Tulalip | Its site shows automated visitors a check. The last deals are from October 23. Its prices came only from Weedmaps. |

The list is in `server/utils/takenDownStores.ts`. Deleting a store's line there brings it back. The hourly and nightly jobs still try all four, and their records stay in `data.json`.

No deals between about 11 PM and 8 AM is normal. The menus hide them while the stores are closed.

**Eight more stores existed only through Weedmaps.** They have no page on the site and no prices since about August 1: Western Bud Burlington, Caravan Cannabis Burlington, Kaleafa Oak Harbor, 210 Cannabis Arlington, PRC Arlington, Northwind Anacortes, A Greener Today Lynnwood, Euphorium Lynnwood.

## 4. Price counts

**Waiting:** the final counts come from the 3:00 AM calculation on December 27.

The live counts were calculated on December 26 at 3:00 AM from October 13 prices, although the pages say December 26. The preview was calculated on Q at 8:07 PM on December 26 from that evening's prices and was not published.

| | Live now (October prices) | Preview (December 26 prices) |
|---|---|---|
| Products compared between stores | 1,318 | 1,361 |
| Stores in the comparisons | 15 | 12 |
| Vaporizers: compared / average gap | 603 / 18% | 588 / 21% |
| Flower: compared / average gap | 356 / 13% | 327 / 23% |
| Pre-rolls: compared / average gap | 192 / 19% | 236 / 14% |
| Concentrate: compared / average gap | 167 / 9% | 210 / 25% |
| Stores with prices: Everett / Bellingham / Mount Vernon | 12 / 5 / 6 | 5 / 5 / 2 |
| Lowest prices listed by area | 1,595 | 1,591 |
| Real price drops shown | 0 | 0 |

The store counts fall because the old ones included stores that no longer give prices.

**What looks wrong or needs a second look:**

1. **2020 Solutions, Pacific Highway.** It is exactly 20% cheaper than its North Bellingham store on 575 of 602 shared products. In October 487 of 509 had the same price in both. Its listed deals don't explain it, and the cause is not known. It puts that store first in "most often cheapest" (586 of 623) and fills much of the widest-gaps list.
2. **The Joint (9 products) and Evolve (43)** are low.
3. **"Drawn from … product listings"** on `/compare` and `/price-index` counts every product ever seen (58,180 in the preview), not today's 18,770.
4. **Price drops stay empty for about a week.** A drop needs 7 days of prices within 30 days, and the gap from October 13 to December 26 broke that.

## 5. What runs, and when

Times are Pacific, as they run in winter.

**On GitHub**

| Job | When | What it makes |
|---|---|---|
| `scrape-ingest.yml` | Every hour, and after each publish | Tries the 14 stores and the four that were taken off, sends the deals to the site, saves them in `data.json` |
| `version-check.yml` | Monthly, on the 1st | Tries newer versions and records the result. Changes nothing on the site. |

**On Q** (only while Erik is signed in to Windows)

| Task | When | What it makes |
|---|---|---|
| GmaS Dutchie Ingest | 2:00 AM | Prices from 17 menus, into `products.db` |
| GmaS Weedmaps Ingest | 2:30 AM | Nothing: Weedmaps refuses all 11 stores (HTTP 406) |
| GmaS Derive Facts | 3:00 AM | Calculates the price files and publishes them |
| GmaS Store Link Check | 3:30 AM | Checks the links of the stores on the site. December 26, still with 18: none broken. |
| Reddit monitor | 5:00 AM | Lists posts that mention the topic; changes nothing on the site |
| GmaS AI Citation Monitor | Mondays | Asks AI services whether they name the site. No real result now: the Perplexity quota is used up and the Anthropic key is refused. |

The setup scripts name times one hour later. The tasks keep summer time, so they run an hour earlier in winter.

Each task opens a warning window on Q when one failed (ADR-122).

**On Render:** the server fetches the Washington gas price once a day, if its key is set there (not checked). Every push to `master` rebuilds the site.

`products.db` exists only on Q. Backing it up is Erik's job.

## 6. Code nothing uses

**Removed (ADR-123).** Nothing in the code, the jobs or the build pointed to these. All tests and the full build passed after each removal.

| Removed | Evidence |
|---|---|
| `server/utils/runScrapers.ts`, its test, its three types, `server/data/logs.json` | Only its own test called it. The log ends June 14. |
| `.github/workflows/scrape-weedmaps.yml` | Its schedule was switched off. The nightly task on Q does this work. |
| `Badge` component, its test and styles | No page used it |
| 10 pass-through exports in `compareRoute.ts` | No file imported them from there |
| `react.svg`, `vite.svg`, `icons.svg`, `client/README.md` | Left over from the project starter |
| 3 saved store pages in `__fixtures__` | No test read them |

**Left in, probably unused.** Each needs a decision, or is used by hand:

- **Six price files that are written every night and read by nothing:** `brand-personas`, `brand-store-matrix`, `cheapest-delivered`, `extraction-health`, `new-arrival-dormancy`, `special-events`. They were built on purpose for later use, so they stay.
- `/api/value/deal-scope` and `/api/value/disparity-rollups`: no caller in this project; someone outside could use them.
- `/discover` and the `tls` and `cloudflare` ways to fetch in `scraper-svc/`: every store uses `browser`.
- `isDealScopeLinkActive`, `buildDisparities`, `getProduct`, `categoriesFrom`: only tests call them.
- `importProductsToSqlite.ts`, `geocodeStores.ts`, `factPackagerRun.ts`, `opportunityFinderRun.ts`, `_template.ts`: run or copied by hand.
- The older `products.json` storage in `productsStore.ts`: used only when no database path is set.
- `render.yaml`: the live service ignores it.
- `design-system/`: reference only, not part of the build.

**The Weedmaps code stays.** That covers the nightly task, `_weedmaps.ts`, `weedmaps-stores.ts` and `scrapeWeedmapsRun.ts`. The calculation still reads its store list.

## 7. What is left of Weedmaps

| Where | What visitors see |
|---|---|
| Prices, anywhere | None. Prices more than one day behind the newest are left out. |
| "Drawn from … product listings" | The total still counts old Weedmaps products |
| Area pages, until the next calculation | Store counts for Everett (12) and Mount Vernon (6) still include such stores |
| `brand-store-matrix`, `extraction-health` | Nothing. No page shows these files. |

The data is from about August 1 and earlier.

## 8. Documents that were wrong

All corrected with ADR-123.

| Document | What was wrong |
|---|---|
| `project-overview.md` | June state. This page replaces it. |
| `index.md` | Pointed to the old overview, said deals are ranked by true cost |
| `architecture-server.md` | Named two addresses and `runScrapers`; left out the price side |
| `architecture-client.md`, `component-inventory.md` | Said cheapest first; it is nearest first. Named components that are gone. |
| `architecture-scraper.md` | Said it runs only on GitHub; it also runs on Q every night |
| `integration-architecture.md` | Left out the whole price path |
| `api-contracts.md` | Left out store, price index, area and status pages |
| `data-models.md`, `source-tree-analysis.md` | Listed the removed log and its types; left out newer files |
| `deployment-guide.md` | Said free plan; it is the paid Starter plan. Alerts were out of date. |
| `development-guide.md` | Old steps for adding a store |
| `products-local-sqlite-ingest.md`, `store-link-liveness-check.md` | Task times and alerts |
| `weedmaps-residential-ingest.md` | Described a daily commit that ended in July, and working prices |
| `ADR.md` | Status line and three "known issues" that are solved |
