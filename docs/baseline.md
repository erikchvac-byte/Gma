# Baseline: how gmaslist.com works today

Written December 26, 2026, from the code, the data files, the live site and the logs on Q. Price counts added December 27. It replaces the June overview.

- **Live version:** commit `a4693b7`, published December 26 at 8:43 PM Pacific. It includes the removals and document fixes in ADR-123 (section 6) and the four store pages taken down in ADR-124 (section 3).
- **On top of it:** the corrected addresses of Kush21 Everett and Hangar 420 Machias (ADR-125), and the price page fixes of ADR-126 (section 4).
- **December 28:** security updates for the packages (ADR-133, section 9), more unused code removed (ADR-134, section 6), the nightly Weedmaps task switched off (ADR-135).
- **Price counts:** final, from the 3:00 AM calculation on December 27 (section 4).

## 1. The short version

The site has two separate sets of data.

| | Deals | Prices |
|---|---|---|
| What it is | Each store's current specials | Every product and price on each store's menu |
| Collected by | A job on GitHub, every hour | A task on Q, every day at 10:00 AM |
| Kept in | `server/data/data.json` | `products.db` on Q, with a daily copy in Erik's Google Drive (ADR-147); the results go to `server/data/derived/` |
| Pages that use it | Home, store pages | Price index, all compare pages, product boxes on the home page, price drops on store pages |
| Works when Q is off | Yes | The pages stay up with the last prices |

14 stores are on the site, all with deals and 13 with prices (Starbuds without, section 3). Four more were taken off because their menus can't be read (section 3).

Weedmaps has refused our requests since about August 1. No Weedmaps price is on any page today, and since December 28 its nightly task is switched off (ADR-135).

## 2. Pages

All pages come from one web server on Render (`server/index.ts`). The code for each page is in `server/routes/`.

| Page | What a visitor sees | Code | Data |
|---|---|---|---|
| `/` | Stores with today's deals, nearest first once a location is set. Each card can hold up to five product boxes, one per type, for products at least 30% below their usual price there (ADR-131). With a location every card says how much farther the store is than the closest one; with a kind of car picked also the gas (ADR-145). | `client/`, `shellRoute.ts` | Deals, `price-drop-picks.json` |
| `/store/<name>` (14) | One store: open or not, address, directions, phone, hours (ADR-143), deals, real price drops, links to its area and its county (ADR-142) | `storeRoute.ts` | Deals, `storeDirectory.json`, `price-vs-own-median.json`, `regional-price-floor.json` |
| `/stores/<county>` (4) | Every legal store in one county, the closest one to each town (ADR-139), and how many more miles and how much more gas the next one is (ADR-145) | `countyRoute.ts` | `storeDirectory.json`, `towns.json` |
| `/price-index` | Widest price gaps between different companies, then inside one company; what is known about tax; gaps by product type, cheapest stores, areas (ADR-140) | `priceIndexRoute.ts` | `disparities.json`, `storeDirectory.json`, `regional-price-floor.json` |
| `/compare` | Summary of price gaps, links to the types, the areas and `/price-index`. On all price pages a store name leads to its page (ADR-141) | `compareRoute.ts` | `disparity-rollups.json`, `disparities.json` |
| `/compare/<type>` (4) | Same product at different stores, different companies first (ADR-140): concentrate, flower, pre-rolls, vaporizers | `compareRoute.ts` | `disparities.json`, `storeDirectory.json` |
| `/compare/<area>` (3) | Lowest prices in Bellingham, Everett, Mount Vernon | `compareRoute.ts` | `regional-price-floor.json` |
| `/compare/<type>/<area>` (12) | Both combined, with a link to the area (ADR-142) | `compareRoute.ts` | `regional-price-floor.json` |
| `/about` | What the site is, questions and answers | `aboutRoute.ts` | Fixed text |
| `/sitemap.xml`, `/robots.txt`, `/llms.txt` | For search engines and AI crawlers. The sitemap lists 41 pages. | `sitemapRoute.ts` | Store list, price files |
| `/status/deals`, `/status/prices` | OK while the data is current, an error when it is old. For an outside monitor. | `statusRoute.ts` | Both sets |
| `/healthz` | Says only that the server is up | `healthzRoute.ts` | None |

The home page and the text pages have the same light look (ADR-042, ADR-144).

A deal older than 24 hours is not shown. The store then reads "No current deals".

Addresses that only programs use:

- `/api/data` (home page) and `/api/ingest` (the GitHub job sends deals here, with a secret).
- `/api/value/price-drop-picks` (home page), `/api/value/disparities` and `/api/value/regional-price-floor` (the hourly job checks that prices are fresh).
- `/api/value/price-vs-own-median`, `/api/value/deal-scope` and `/api/value/disparity-rollups`: nothing in this project calls them.

## 3. Stores

Deals as shown on the live site at 8:03 PM on December 26. Products from the 2:00 AM collection on December 27, in total 18,783.

| Store | Deals | Products | Note |
|---|---|---|---|
| Kush21 Everett | 3 | 2,116 | |
| The Joint, Everett | 1 | 9 | Very low. The same number in both collections, so not a one-time failure. It listed far more before October. See section 4. |
| Lidz Cannabis, Everett North | 3 | 1,097 | Was KushMart North. The code still uses the name `kushmart-north`. |
| Local Roots, Everett (128th) | 8 | 2,000 | |
| Hangar 420, Machias | 1 | 1,554 | In Snohomish. The code still uses the name `hangar-420-everett`. Its 45% sale is not in our prices, see section 4 |
| Hangar 420 West | 1 | 1,563 | Same |
| Happy Time, Mount Vernon | 2 | 626 | Deals come from its own site |
| CannaZone, Old Hwy 99 | 1 | 1,614 | Its 50% sale is not in our prices, see section 4 |
| Sweet Relief, Mount Vernon | 1 | 120 | Collected, but in no price comparison |
| Evolve, Bellingham | 1 | 43 | Very low. The same number in both collections. See section 4. |
| CannaZone, Bellingham | 2 | 2,290 | Its 30% sale is not in our prices, see section 4 |
| 2020 Solutions, North Bellingham | 6 | 2,248 | |
| 2020 Solutions, Pacific Highway | 3 | 2,487 | 20% below its North store, see section 4 |
| Starbuds, Bellingham | 1 | 1,016 | Deals come from its own site. Its Dutchie menu has not changed since October 1, so its prices are left out (ADR-129) |

**Taken off the site (4).** Erik decided this on December 26. Their pages answer "not found", and no page, sitemap or store count includes them. Since the calculation on December 27, no price page names them either.

| Store | Why it can't be read |
|---|---|
| Jet Cannabis | Its Dutchie menu is empty |
| Salish Coast Cannabis | Same |
| The Vault, Silvana | Same |
| Remedy Tulalip | Its site shows automated visitors a check. The last deals are from October 23. Its prices came only from Weedmaps. |

The list is in `server/utils/takenDownStores.ts`. Deleting a store's line there brings it back. The hourly and daily jobs still try all four, and their records stay in `data.json`.

No deals between about 11 PM and 8 AM is normal. The menus hide them while the stores are closed.

**Eight more stores existed only through Weedmaps.** They have no page on the site and no prices since about August 1: Western Bud Burlington, Caravan Cannabis Burlington, Kaleafa Oak Harbor, 210 Cannabis Arlington, PRC Arlington, Northwind Anacortes, A Greener Today Lynnwood, Euphorium Lynnwood.

## 4. Price counts

These are the counts to compare with from now on. They come from the 3:00 AM calculation on December 27, which used the 2:00 AM prices of the same night. The live pages show the same numbers.

| | Before (October prices) | Evening preview (December 26, 6:43 PM prices) | **Baseline (December 27, 2:00 AM prices)** |
|---|---|---|---|
| Products compared between stores | 1,318 | 1,361 | **1,362** |
| Stores in the comparisons | 15 | 12 | **12** |
| Vaporizers: compared / average gap | 603 / 18% | 588 / 21% | **590 / 24%** |
| Flower: compared / average gap | 356 / 13% | 327 / 23% | **326 / 27%** |
| Pre-rolls: compared / average gap | 192 / 19% | 236 / 14% | **236 / 17%** |
| Concentrate: compared / average gap | 167 / 9% | 210 / 25% | **210 / 26%** |
| Stores with prices: Everett / Bellingham / Mount Vernon | 12 / 5 / 6 | 5 / 5 / 2 | **5 / 5 / 2** |
| Lowest prices listed by area | 1,595 | 1,591 | **1,592** |
| Real price drops shown | 0 | 0 | **0** |

Stores most often cheapest, December 27:

| Store | Cheapest on | Of its compared products |
|---|---|---|
| 2020 Solutions, Pacific Highway | 597 | 624 |
| CannaZone, Bellingham | 114 | 147 |
| Local Roots, Everett (128th) | 109 | 190 |
| Kush21 Everett | 88 | 166 |
| Lidz Cannabis, Everett North | 52 | 139 |

These counts are against every store, the other store of the same chain included. The pages count only against other companies since ADR-140.

The store counts fell because the old ones included stores that no longer give prices.

**What looked wrong, and what ADR-126 changed.**

1. **Store-wide sales at four stores are missing from the prices.** These sales are switched off at night, when the prices are collected. The site then shows the full price all day.

   | Store | Sale in the evening | Price at 2:00 AM against 6:43 PM |
   |---|---|---|
   | CannaZone, Old Hwy 99 | 50% off | Double, on all 130 products checked |
   | CannaZone, Bellingham | 30% off | 43% higher, on all 127 |
   | Hangar 420, Machias | 45% off | 82% higher, on 330 of 350 |
   | Hangar 420 West | 45% off | 82% higher, on 332 of 364 |

   Example: Phat Panda OG Chem, 28 g, at CannaZone Old Hwy 99 was $100 in the evening. The site shows $200, and it is the widest gap on the price index. The four stores are in 540 of the 1,362 comparisons. In 163 of them another store is named cheapest than with the evening prices.

   ADR-126: the price pages now name the stores whose posted store-wide sale is not in the prices, and say when the prices were checked. ADR-128 moves the collection to 10:00 AM, in opening hours, so the sales come into the prices. In the run of December 27, 4:34 PM they were in: half price on 149 of 152 compared products at CannaZone Old Hwy 99, 30% less on 146 of 147 at CannaZone Bellingham, 45% less on 330 of 355 at Hangar 420 Machias and on 329 of 369 at Hangar 420 West.
2. **2020 Solutions, Pacific Highway, is still 20% cheaper than its North Bellingham store,** on 576 of 603 shared products, evening and night alike. This looks real and not like a mistake in the calculation. On products compared in October too, North went up by 25% (155 of 175) and Pacific Highway stayed the same (146 of 171). So both had 20% off in October, and only Pacific Highway still has it. This is worked out from the prices and not confirmed with the store.
3. **The Mount Vernon pages promise more than they show.** They say each product is sold at two or more Mount Vernon stores. That is true for 1 of the 162 products listed. The others are at one Mount Vernon store and at stores elsewhere. The same happens less often elsewhere: 182 of 792 products on the Bellingham pages and 80 of 638 on the Everett pages are at only one store in that area. ADR-126: each area page now says how many of its products two or more of its stores sell.
4. **The Joint (9 products) and Evolve (43)** are still low. Days when only the first screen of a menu was read go back to July (105 to 122 products instead of about 2,000 and 1,171), so this is most likely on our side: the walk through the numbered menu pages added nothing. ADR-126 changes how the walk starts and logs whether it worked. The first run with that version, on December 27 at 4:34 PM, read 1,943 and 1,385 products.
5. **"Drawn from 53,660 product listings"** on `/compare` and `/price-index` counts every product ever seen, not today's 18,783. ADR-126: only current listings are counted, from the first calculation with that version.
6. **Product boxes and price drops stay empty until about January 2, 2027.** Both need 7 days of prices within 30 days, and the gap from October 13 to December 26 broke that.

## 5. What runs, and when

Times are Pacific, as they run in winter.

**On GitHub**

| Job | When | What it makes |
|---|---|---|
| `scrape-ingest.yml` | Every hour, and after each publish | Tries the 14 stores and the four that were taken off, sends the deals to the site, saves them in `data.json` |
| `tell-search-engines.yml` | Once a day, from 12:47 PM Pacific | Looks at every page and tells Bing which ones changed, and writes down the answer in `.github/indexnow.json` (ADR-146) |
| `version-check.yml` | Monthly, on the 1st | Tries newer versions and records the result. Changes nothing on the site. |

**On Q** (only while Erik is signed in to Windows)

| Task | When | What it makes |
|---|---|---|
| GmaS Dutchie Ingest | 10:00 AM (2:00 AM until December 27) | Prices from 17 menus, into `products.db` |
| GmaS Weedmaps Ingest | Never: switched off December 28 (ADR-135) | Nothing before that either: Weedmaps refuses all 11 stores (HTTP 406) |
| GmaS Derive Facts | 11:00 AM (3:00 AM until December 27) | Calculates the price files and publishes them. Then the price history is copied to Google Drive (ADR-147) |
| GmaS Store Link Check | 3:30 AM | Checks the links of the stores on the site. December 26, still with 18: none broken. |
| Reddit monitor | 5:00 AM | Lists posts that mention the topic; changes nothing on the site |
| GmaS AI Citation Monitor | Never: switched off December 28 (ADR-132) | Asked AI services whether they name the site. The citation-share report and the search for mentions without a link ran in the same task, so their weekly runs stopped too. |

The two price tasks keep their time all year. For the other tasks the setup scripts name times one hour later: they keep summer time, so they run an hour earlier in winter.

Each task opens a warning window on Q when one failed (ADR-122). The monthly version test shows there only when something the site uses today fails (ADR-149).

**On Render:** the server fetches the Washington gas price every six hours. The county pages state the price and its week (ADR-145). Every push to `master` rebuilds the site.

`products.db` stands on Q. After each price calculation a script copies it to the folder `Gmas List price history` in Erik's Google Drive (ADR-147): one full copy a month and a small one on the other days, of which the last 7 days and the newest 2 full ones are kept. Beside the prices it holds deals, THC, how each store was read, the gas price by week and the state's sales by county, for looking back (ADR-148). No page reads those.

## 6. Code nothing uses

**Removed (ADR-123).** Nothing in the code, the jobs or the build pointed to these. All tests and the full build passed after each removal.

| Removed | Evidence |
|---|---|
| `server/utils/runScrapers.ts`, its test, its three types, `server/data/logs.json` | Only its own test called it. The log ends June 14. |
| `.github/workflows/scrape-weedmaps.yml` | Its schedule was switched off. The nightly task on Q did this work until December 28. |
| `Badge` component, its test and styles | No page used it |
| 10 pass-through exports in `compareRoute.ts` | No file imported them from there |
| `react.svg`, `vite.svg`, `icons.svg`, `client/README.md` | Left over from the project starter |
| 3 saved store pages in `__fixtures__` | No test read them |

**Removed on December 28 (ADR-134).** Erik decided it. No page, route, status check or other calculation read these.

| Removed | Note |
|---|---|
| Five price files with their code and tests: `brand-personas`, `brand-store-matrix`, `cheapest-delivered`, `new-arrival-dormancy`, `special-events` | Written every day, read by nothing |
| The file `extraction-health` | Its calculation stays: the area prices use it to claim no gap where a store's collection looks broken |
| `brandKey.ts` | Only two of the five used it |
| `isDealScopeLinkActive`, `buildDisparities`, `getProduct`, `categoriesFrom` | Only tests called them |

The six old files were deleted from `server/data/derived/` on December 29, after the first calculation on the new code (ADR-134 says why it had to wait). Older versions are in git.

**Left in, probably unused.** Each needs a decision, or is used by hand:

- `/api/value/deal-scope` and `/api/value/disparity-rollups`: no caller in this project; someone outside could use them.
- `/discover` and the `tls` and `cloudflare` ways to fetch in `scraper-svc/`: every store uses `browser`.
- `importProductsToSqlite.ts`, `geocodeStores.ts`, `factPackagerRun.ts`, `opportunityFinderRun.ts`, `_template.ts`: run or copied by hand.
- The older `products.json` storage in `productsStore.ts`: used only when no database path is set.
- `render.yaml`: the live service ignores it.
- `aiCitationRun.ts`, `citationShareRun.ts`, `unlinkedMentionFinderRun.ts` and `ai-citation-local.ps1`: the citation monitor's task. It is switched off since December 28 (ADR-132), so they run only by hand.
- `design-system/`: reference only, not part of the build.

**The Weedmaps code stays.** That covers the nightly task's scripts (the task itself is switched off, ADR-135), `_weedmaps.ts`, `weedmaps-stores.ts` and `scrapeWeedmapsRun.ts`. The calculation still reads its store list.

## 7. What is left of Weedmaps

| Where | What visitors see |
|---|---|
| Prices, anywhere | None. Prices more than one day behind the newest are left out. |
| "Drawn from … product listings" | The total still counts old Weedmaps products |
| Area pages | None since December 27. The store counts are now 5 for Everett and 2 for Mount Vernon. |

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

## 9. Packages with known security problems

Counted with `npm audit` on December 28 (ADR-133).

| | Before | After |
|---|---|---|
| All packages: site, build and tests | 50 | **9** |
| The packages the live server is installed with | 16 | **9** |

All nine belong to `cheerio`, which reads the web pages of the stores without a standard Dutchie menu. No version without them exists yet. The live server doesn't load cheerio; only the deals job on GitHub does.

The tasks on Q run from folders with their own installed packages. Those change only with `npm install` in each folder.
