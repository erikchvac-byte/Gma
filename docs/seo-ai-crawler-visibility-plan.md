# gmas list — Visibility Plan (Search, AI Crawlers, Site Visits)

> Status: planning artifact, **partially implemented**. Written 2026-06-24. Point to this file for the full plan; do not re-derive it from scratch.
>
> **Progress (2026-07-25) — the crawler-reach stack is now COMPLETE and always-on.** Phase 0a-HTML + 0b shipped (**ADR-097**: the homepage renders real deal/store HTML inside `#root`; AgeGate + location onboarding mount behind `inert`/`aria-hidden` overlays so JS crawlers read the feed while humans stay gated). Per-store pages shipped (**ADR-099**: `/store/<id>` with `LocalBusiness` JSON-LD, linked from the homepage crawler-HTML + enumerated in the sitemap — this closes Phase 1a and the JSON-LD half of Phase 1). Per-store honest price drops shipped (**ADR-100**: each SKU priced below its OWN rolling median rendered as prose — "$9 vs usual $18" — NEVER `Offer`/`Product` schema, holding the not-a-seller posture, ADR-066). Availability was solved twice: first a `/healthz` + free UptimeRobot keep-warm (**ADR-098**, monitor #803591198), then **superseded the same day by upgrading Render to the paid Starter plan (ADR-101)** — the instance is now always-on, so a crawl can never hit a cold "service waking up" page. Live-verified 2026-07-25: `robots.txt` allows all + points to the sitemap, `/store/*` serve real prose, 0 `Offer`/`Product` schema and 1 `LocalBusiness` per store page. **Still open (all outward-facing or optional):** submit `sitemap.xml` to Google Search Console + Bing Webmaster Tools (Phase 6); OG/Twitter Card meta tags; human-facing SPA links from the in-app store cards to their `/store/<id>` pages.
>
> **Progress (2026-07-10):** Two server-rendered, crawlable surfaces have shipped and are live on gmaslist.com, both registered before the SPA fallback (the Phase 0a "content in the HTML as delivered by Express" unlock, done page-by-page rather than by injecting into the shell): (1) `/about` + FAQ entity page with Service/FAQPage/WebSite/Organization JSON-LD (**ADR-078**); (2) `/compare` + `/compare/:category` cross-store price-comparison pages with `Dataset` JSON-LD (**ADR-079**) — this realizes the spirit of **Phase 2 (Information Gain)** below, but over the derivation engine's honest derived facts (`disparities.json`/`disparity-rollups.json`), NOT the ingest-time `data.json` stats this doc originally proposed. **Schema note reaffirmed:** both surfaces avoid `Product`/`AggregateOffer` commerce schema per Phase 1's recommendation (`/compare` uses `Dataset`, not a store leaderboard). **Also shipped (2026-07-10, ADR-080):** Phase 1 `robots.txt` + `sitemap.xml` — both as Express routes (`server/routes/sitemapRoute.ts`), the sitemap listing `/`, `/about`, `/compare`, and one `/compare/<category>` URL per live category (enumerated from the same derived rollups the `/compare` index links from). **Phase 0a is now SPLIT (2026-07-11, ADR-082):** the **perf half SHIPPED** — Express injects the `/api/data` payload as an inline `window.__GMA_DATA__` script into the served SPA shell (`server/routes/shellRoute.ts` + `server/utils/buildApiData.ts`); `useDeals` reads it synchronously and skips the boot fetch, killing the JS → `/api/data` → render LCP chain. That is a JS data blob, so it delivers **no** crawler-readable deal HTML — non-JS crawlers (GPTBot/PerplexityBot) still see zero deal content. The **crawler-visible-HTML half remains open and is now 0b-legal-gated**: ADR-082 concluded any human-visible deal markup paints before the JS-mounted AgeGate = the same WAC 314-55-155 question as Phase 0b, so it was deferred to `deferred-work.md` pending the legal call (this supersedes ADR-052's planning view that the inside-`#root` inject could ship without legal review — the implementation folded it behind 0b anyway; do 0a-crawler + 0b together). **Still open:** Phase 0a crawler-HTML half (0b-gated), Phase 0b (AgeGate mounting — legal-gated), the REST of Phase 1 (OG/Twitter meta tags, per-store `LocalBusiness` JSON-LD), Phase 1a per-store routes, Phase 3 (robots policy is settled at "allow all" but not separately reviewed), Phases 5–6 (incl. Search Console sitemap submission).
>
> **Lighthouse baseline (live gmaslist.com, mobile, 2026-07-10):** SEO **100**, accessibility **100**, best-practices **100**; performance **54**, agentic-browsing **43**. Remediation shipped same day (**ADR-081**): `/llms.txt` Express route (Phase 4 below — the SPA shell had been served there, failing the audit), skeleton `minHeight` CLS fix (0.367 → ~0 expected), async Google-Fonts CSS (~870ms off render-blocking). Agentic-browsing should reach ~100 on re-run. **Performance will NOT reach ~100 without Phase 0a feed SSR/deal-data injection** — FCP/LCP (4.1s/4.9s) are bound by the JS → `/api/data` → render chain, which is exactly the Phase 0a blocker this plan already ranks as ~90% of the value. Re-run Lighthouse after deploy to confirm.
>
> Constraint honored throughout: **no visual/layout/style rewrite.** Every item below is backend, markup-only (meta/JSON-LD/static files), or — in exactly one case (Phase 0b) — a *behavioral* change to `AgeGate.tsx` that does not touch its visuals.

## 0. Framing: this is local/regional discovery, not national SEO

gmas list only has value to someone who can drive to one of the 21 WA stores in the dataset. WAC 314-55-155 also explicitly prohibits targeting out-of-state users (`GMAS_LIST_BRIEF.md` §7). Ranking nationally would be wasted effort and mild compliance friction — out-of-state visits don't convert and aren't supposed to be solicited. Every phase below is framed around **local/regional discovery** (Marysville/Snohomish County and the towns the 21 stores sit in), not broad national visibility. If you want to optimize for national reach instead, say so explicitly — it changes the schema and content strategy and reopens the out-of-state-targeting question.

## Leverage hierarchy — read this before the phases

Phase 0 is roughly 90% of the value. Everything after it is incremental polish on top of a site that, today, has **nothing to polish** — confirmed live via `site:gmaslist.com`, which returns **zero indexed pages**. Not even the age-gate shell is indexed. Phases 1–6 are real but secondary; don't let them crowd out Phase 0.

---

## Phase 0 — Make the site visible to crawlers at all (the blocker)

**Current state, confirmed from code:**
- `server/index.ts` serves the same static `client/dist/index.html` for every route (SPA fallback regex). There are zero server-rendered, route-distinct URLs.
- `client/index.html` is a bare shell: `<div id="root"></div>` + a script tag. No content exists in the HTML Express sends.
- `client/src/components/AgeGate.tsx:37` — `if (isIn) return <>{children}</>`. Until age is confirmed (client-side state/localStorage), `children` — `Header`, `DealFeed` (every deal/store), `DisclaimerFooter` — is **never mounted into the DOM**. Only the gate's own text exists.

**Why this is two coupled problems, not one:**
- Non-JS-executing crawlers (most AI crawlers per the validated research this session: GPTBot, PerplexityBot, OAI-SearchBot) fetch raw HTML and don't run JavaScript. They need deal content present in the HTML *as delivered by Express* — today that's an empty shell, so they get nothing no matter what AgeGate does.
- JS-executing crawlers (Googlebot) do run the React app, but hit AgeGate's conditional mount and see only "Are you 21 or older?" — never the deals.

Fixing only one half doesn't fix visibility. Both are needed.

### 0a. Server-side content delivery (backend-only, no visual change)
Options, lightest to heaviest:
- **Lightest:** Express injects a snapshot of current deal/store data into `index.html` server-side before sending it (string templating into the existing static file, no new framework). Cheapest, smallest blast radius.
- **Heavier:** Pre-render at build/ingest time (since data already refreshes hourly via the Actions cron → `/api/ingest`) into a static HTML fragment Express serves.
- **Heaviest:** Full SSR (React server rendering). Not recommended here — disproportionate rewrite for a 21-store flat-file app.
- **Recommendation:** start with the lightest option (server-side data injection into the existing shell). It's backend work, touches `server/index.ts` and possibly a new template step, and changes zero CSS/layout.

### 0b. AgeGate: keep content mounted, gate it visually instead of structurally
Today AgeGate withholds `children` from the DOM entirely. The common, compliant pattern other legal cannabis sites use (Weedmaps, Leafly) is the inverse: mount the real content, but overlay the gate on top (fixed-position dialog, `aria-modal`, focus-trap, `pointer-events` blocked on the underlying content) so a human visitor cannot interact with or meaningfully see the page until they confirm — while the markup is present for anything that fetches the HTML.

**This requires legal/compliance review before implementing — it is not my call to bless.** `GMAS_LIST_BRIEF.md` §7 mandates the age gate, the 21+ language, and that mandated warnings appear "in advertising/marketing surfaces" — but it doesn't explicitly address whether content may exist in page markup while visually/interactively blocked from a human. That's a real distinction with real precedent in the industry, but it's a WA cannabis-advertising-law question, not an engineering one. Flag it, get a yes/no, then implement.

**Visual impact:** zero. The overlay dialog still looks and behaves exactly as it does now to a human visitor; only the DOM-mounting logic changes.

---

## Phase 1 — Basic technical SEO foundation (all backend / markup-only, no visual change)

- ✅ **`robots.txt` + `sitemap.xml` — SHIPPED 2026-07-10 (ADR-080).** Served as Express routes (`server/routes/sitemapRoute.ts`), NOT static `client/public` files, so the sitemap can enumerate `/compare/<category>` URLs from the same derived rollups the `/compare` index links from (an entry can never 404). robots allows all crawlers except `/api/`; sitemap lists `/`, `/about`, `/compare` + per-category. **No per-deal URLs** (deals churn hourly → thin rotting pages); per-store URLs wait on Phase 1a.
- ⬜ `<link rel="canonical">`, `<meta name="description">`, Open Graph + Twitter Card tags in `client/index.html` (or injected server-side alongside Phase 0a). Currently `index.html` has only a `<title>` — no description, no OG, no canonical.
- **JSON-LD: `LocalBusiness`, not `Product`/`AggregateOffer`.** The blueprint document (fact-checked earlier this session) pushed aggressive cannabis product/offer schema hard — that's a Google-restricted category with real risk and little rich-result upside. The 21 stores are real entities with real addresses and already-committed `lat`/`lng` (ADR-044) — that's accurate, low-risk, locally-relevant structured data. Emit `LocalBusiness` blocks per store (name, address, geo, url) instead of product-level commerce schema.

### 1a. Stable per-store pages (this is the one route-architecture change)
Add server-routed, crawlable URLs per store (e.g. `/store/<slug>`) that render that store's current deals using the same Phase 0a content-delivery mechanism. Stable because stores don't churn (21 fixed entities); avoids the thin-content problem of per-deal URLs. This is backend routing + the existing visual components reused as-is — no new design.

---

## Phase 2 — Honest "Information Gain" content (backend, computed at ingest)

> **Superseded in practice (2026-07-10, ADR-079).** This is now delivered by the derivation engine, not ingest-time `data.json` stats: honest cross-store price-disparity facts are precomputed daily on the home machine and served read-only, and `/compare` + `/compare/:category` publish them as `Dataset`-schema comparison pages. The "regional stats as plain honest text" idea below stands, but the source is the derived facts. The brand personas and the new-arrival/dormancy feed, once candidates for more such pages, are no longer calculated (ADR-134, 2026-12-28); a page on them would need that code back from git.

The original blueprint's claim that an aggregator needs computed proprietary metrics to avoid being flagged as low-value duplicate content is directionally reasonable (and matches Google's actual "doesn't reproduce existing content" guidance) — but its execution (real-time SQL set-based batch ops) doesn't fit this stack. **There is no SQL database; the store is `data/data.json`.** Drop the SQL-batch framing entirely.

Instead: compute regional stats (median price, lowest local price, savings delta) inside the existing ingest step (`server/routes/ingestRoute.ts` / the hourly Actions cron path) and store them alongside the deal data already being written. Surface them as plain, honestly-labeled text on the home/store pages (e.g. "Regional median: $45.50 · Lowest nearby: $34.99"). No "algorithmic E-E-A-T" framing — that term was debunked in the earlier fact-check as not a real Google ranking mechanism; this is just useful, accurate summary text.

---

## Phase 3 — Crawler access policy (robots.txt directives — your call, here's the recommendation)

From this session's validated research:
- **AI search-citation crawlers** (cite sources in answers): `Claude-SearchBot`, `OAI-SearchBot`, `PerplexityBot`. Recommend **allow** — this is exactly the kind of local-discovery visibility you want once Phase 0 makes there be something to cite.
- **AI training crawlers** (feed model pretraining, not search answers): `ClaudeBot`, `GPTBot`, `Google-Extended`. Your call — allowing them doesn't drive visits, blocking them doesn't cost visits either. No strong recommendation either way; default allow is fine unless you have a reason to restrict training use of the data.
- **Agentic dev-tool fetchers** (Claude Code, Cursor, MCP servers): not really a robots.txt decision — they fetch like a browser/CLI tool, not a bulk crawler.

---

## Phase 4 — llms.txt (low priority, correctly scoped)

Per the fact-check completed earlier this session and your own follow-up confirmation: Google Search and AI Overviews **explicitly ignore** llms.txt; it's fetched almost entirely by IDE/agentic dev tools (Cursor, Claude Code, MCP servers), not AI search crawlers. **Do not treat this as an Overview-visibility lever.** If you want it anyway for the dev-tool audience, it's cheap (one static text file, no visual or architectural impact) — fine to add in Phase 1 alongside robots.txt/sitemap, but it should not be prioritized or expected to move search visibility.

✅ **SHIPPED 2026-07-10 (ADR-081), as an Express route rather than a static file.** Trigger: the first live Lighthouse run (agentic-browsing category) flagged that the SPA fallback was serving the React shell at `/llms.txt` — actively malformed, worse than absent. `buildLlmsTxt`/`llmsTxtRoute` live in `server/routes/sitemapRoute.ts`: llmstxt.org Markdown (H1 + blockquote entity summary reusing `ENTITY_DESCRIPTION`) linking `/`, `/about`, `/compare`, and one `/compare/<category>` per live rollup category — same single-source enumeration as the sitemap. Expectations unchanged: this serves the agentic/dev-tool audience, not Google.

---

## Phase 5 — Off-site / general visit growth (outside the codebase)

Since the stated goal includes site visits broadly, not just crawler optimization:
- **Google Business Profile** — not for gmas list itself (it's not a physical business), but worth confirming none of the 20 stores' GBP listings conflict with how gmas list represents them.
- Local press/community mentions (Marysville/Snohomish County local news, Reddit r/washingtonstoners-style communities, local Facebook groups) — backlinks from locally-relevant sources help local search far more than generic backlinks.
- Bing Webmaster Tools submission — same sitemap as Google, low effort, non-trivial share of search traffic.
- ✅ IndexNow, shipped 2026-12-28 (ADR-146): Bing is told once a day which pages changed.

These are outward-facing (publishing, submitting to third-party tools) — flag before acting, per the Ask/Act boundary.

---

## Phase 6 — Measurement

- Google Search Console + Bing Webmaster Tools — verify ownership, submit the new sitemap, watch indexing status (currently: zero pages indexed, so this will show the before/after directly).
- Server-side log monitoring for crawler user-agents (GPTBot, ClaudeBot, Googlebot, etc.) hitting `/` and `/store/*` — confirms Phase 0/1 are actually being fetched, not just theoretically fixed.

---

## What touches what (classification recap)

| Phase | Backend-only | Frontend markup-only (no visual change) | Frontend behavior (visual unchanged, logic changes) | Needs legal review first |
|---|---|---|---|---|
| 0a server content delivery | ✅ | | | |
| 0b AgeGate mounting | | | ✅ | ✅ **yes** |
| 1 robots/sitemap/meta/OG/JSON-LD | | ✅ | | |
| 1a per-store routes | ✅ (+ reuses existing components) | | | |
| 2 Information Gain stats | ✅ | | | |
| 3 crawler access policy | ✅ (robots.txt) | | | |
| 4 llms.txt | ✅ | | | |
| 5 off-site | n/a (outside repo) | | | flag before publishing |
| 6 measurement | n/a (tooling) | | | |

**Recommended order:** 0a + 0b together (the actual unlock) → 1 + 1a (foundation) → 6 (confirm it worked) → 2/3/4/5 (incremental, any order).
