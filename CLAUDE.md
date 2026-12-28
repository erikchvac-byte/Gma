# Happy (gmas list) — project instructions

> **Rule from Erik, Dec 28, 2026, in his words:** Make sure you have not stopped before the entire task is complete. Use the permissions already granted before asking me for additional permissions. Only ask for new permissions when they are genuinely required to proceed.

> **Read the strategy first.** [STRATEGY.md](./STRATEGY.md) is the top of the doc stack — the one-page thesis on why the product wins and the priority between the derivation engine (the moat) and AI-search / crawler reach. Right now **reach is the binding constraint**; do not default to engine-first work. **Exception, decided by Erik on 2026-12-28:** the product boxes on the store cards (ADR-131).

## Doc stack (read in this order)

1. [STRATEGY.md](./STRATEGY.md) — why the product wins + the priority ruling (top of stack).
2. [GMAS_LIST_BRIEF.md](./GMAS_LIST_BRIEF.md) — binding brand / UX / legal design contract.
3. [ADR.md](./ADR.md) — canonical engineering decision ledger.

The global rules in `~/CLAUDE.md` (ADR upkeep, safety, environment checks, ask/act boundary, etc.) still apply on top of these.

## Diagnosing SEO / crawl / index / reach issues

**Before concluding anything about — or taking any action on — a crawl/index/ranking/AI-citation issue, OR acting on a third-party SEO audit (Semrush, Lighthouse, PageSpeed, an SEO checklist), you MUST follow [docs/seo-indexing-diagnostic-protocol.md](./docs/seo-indexing-diagnostic-protocol.md).**

Non-negotiable rules from that protocol:
- A third-party audit metric is a **hypothesis, not a verdict.** Confirm against the authoritative source (Google Search Console for Google; the Phase-0 citation monitor for AI engines, switched off since 2026-12-28 (ADR-132), so an AI finding cannot be `Confirmed` until it runs again) before acting. Grade every finding `Confirmed` / `Deduced` / `Hypothesized`; act only on `Confirmed`.
- Resolve the fork **`Discovered – not crawled` (crawl problem — page content is irrelevant, Google never fetched it) vs `Crawled – not indexed` (fetched and rejected — only here is thin/duplicate content actionable)** before choosing any remedy. Conflating these produced a real false flag (2026-07-29 "thin content" mis-read; see `investigations/semrush-site-audit-investigation.md`).
- GSC is Google-only — never infer AI-engine reach from it.

## Adding a category or a new data type

**Before adding a new product category (a Dutchie `type` string) or a new derived fact / page type, follow [docs/data-propagation-protocol.md](./docs/data-propagation-protocol.md).** New data must reach *every* mechanism that consumes its kind — not just the file you were editing.

Non-negotiable rules from that protocol:
- **Single-source every list; never re-type a category literal.** Edit the source of truth (`DEFAULT_PRODUCT_CATEGORIES` for categories) and let it fan out; the protocol's maps trace each touchpoint.
- Prefer an enforced invariant over a checklist: **fan-out-from-one-source > CI guard test > checklist.** Add a guard test for any manual sync step.
- Honest Math: a new category stays **out** of `WEIGHT_BASED_CATEGORIES` (no `$/gram`) until it has a real product-weight basis.
- The known gap: a new `server/data/derived/*.json` must be appended to `$derivedFiles` in `scripts/derive-facts-local.ps1` or it never republishes (a test in `deriveFactsRun.test.ts` fails when one is missing).
