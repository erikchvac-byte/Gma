import { pathToFileURL } from 'node:url'
import { dutchieProductScrapers, type ProductScraper } from '../scrapers/dutchie-stores.js'
import { normalizeProduct } from '../utils/normalizeProduct.js'
import { persistProductObservations, DEFAULT_PRODUCTS_PATH } from '../utils/productsStore.js'
import { openProductsDb, persistObservationsToDb, DEFAULT_PRODUCTS_DB_PATH } from '../utils/productsDb.js'
import { recordStoreReadings, type MenuReading } from '../utils/lookBack.js'
import type { ProductRecord, RawProduct } from '../types/index.js'

// Commit-back product-price scrape (SPEC-dutchie-product-pricing CAP-4/CAP-6, ADR-053).
// The CI counterpart to ingestRun, but for PRODUCTS: it scrapes each store's menu,
// normalizes every product to unit economics, APPENDS a timestamped observation to
// products.json, and lets CI commit the file back to the repo. It writes the dataset
// directly (no HTTP push) because the durable store is the git-tracked file — Render's
// disk is ephemeral, so a server-written file would lose history every deploy.
//
// Runs at a LOWER frequency than the hourly deals cron (prices move slowly, payload is
// heavy). Fail-soft per store: an empty/failed scrape contributes no records and never
// aborts the others; a store that returns products gets its observation appended.

export interface RunProductScrapeOptions {
  stores: string[]
  registry?: Record<string, ProductScraper>
  productsPath?: string
  now?: string
  // ADR-077 AC7: injectable write sink. Defaults to the legacy JSON commit-back path (keeps
  // unit tests + any bridge running); the CLI wires the local SQLite append (persistObservationsToDb).
  // Return is `unknown` (awaited) so both the async JSON persist and the sync DB append fit.
  persist?: (records: ProductRecord[], now: string) => unknown
}

export interface RunProductScrapeOutcome {
  ok: boolean
  // per store: number of products observed this run, or 'error'
  results: Record<string, number | 'error'>
  recordsWritten: number
  // how each store's menu was read (ADR-148)
  readings: Record<string, MenuReading>
  readAt: string
}

export async function runProductScrape(
  opts: RunProductScrapeOptions,
): Promise<RunProductScrapeOutcome> {
  const registry = opts.registry ?? dutchieProductScrapers
  const productsPath = opts.productsPath ?? DEFAULT_PRODUCTS_PATH
  const now = opts.now ?? new Date().toISOString()
  const persist =
    opts.persist ?? ((records: ProductRecord[], n: string) => persistProductObservations(records, n, productsPath))

  if (opts.stores.length === 0) {
    console.error('[productsRun] no stores to scrape')
    return { ok: false, results: {}, recordsWritten: 0, readings: {}, readAt: now }
  }

  const records: ProductRecord[] = []
  const results: Record<string, number | 'error'> = {}
  const readings: Record<string, MenuReading> = {}
  let ok = true

  for (const id of opts.stores) {
    const scrape = registry[id]
    if (!scrape) {
      results[id] = 'error'
      ok = false
      console.error(`[productsRun] ${id}: no product scraper registered`)
      continue
    }
    try {
      const raws = await scrape((reading) => { readings[id] = reading })
      for (const raw of raws) records.push(normalizeProduct(raw, id, now))
      results[id] = raws.length // 0 = empty menu this run (not an error — kept soft)
    } catch (err) {
      results[id] = 'error'
      readings[id] = { status: 'failed', products: null, missed: null }
      ok = false
      console.error(`[productsRun] ${id}: scrape failed`, err)
    }
  }

  // Append every observation via the configured sink (DB locally, JSON in tests/bridge).
  if (records.length > 0) {
    await persist(records, now)
  } else {
    // One empty menu is soft; every menu empty is a dead source (ADR-120/121), never a success.
    ok = false
    console.error('[productsRun] no store returned a single product')
  }

  return { ok, results, recordsWritten: records.length, readings, readAt: now }
}

// `--store <id>` selects one store; omitted = all registered product stores.
export function parseStoreArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--store')
  return i >= 0 ? argv[i + 1] : undefined
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const all = Object.keys(dutchieProductScrapers)
  let stores: string[]
  if (args.includes('--store')) {
    const storeArg = parseStoreArg(args)
    if (!storeArg) {
      console.error('[productsRun] --store requires a store id')
      process.exit(1)
    }
    if (!all.includes(storeArg)) {
      console.error(`[productsRun] unknown store "${storeArg}". Valid: ${all.join(', ')}`)
      process.exit(1)
    }
    stores = [storeArg]
  } else {
    stores = all
  }

  // ADR-077: the durable store is now the local SQLite DB (products.json left git). Append
  // straight into products.db — the home path is set via PRODUCTS_DB_PATH by the local runner.
  const dbPath = process.env.PRODUCTS_DB_PATH ?? DEFAULT_PRODUCTS_DB_PATH
  const { ok, results, recordsWritten, readings, readAt } = await runProductScrape({
    stores,
    persist: (records, n) => persistObservationsToDb(records, n, dbPath),
  })
  for (const [id, r] of Object.entries(results)) console.log(`[productsRun] ${id}: ${r}`)
  console.log(`[productsRun] ${recordsWritten} observations appended → ${dbPath}`)
  // After the prices, which stand by now whatever happens here
  const db = openProductsDb(dbPath)
  try {
    recordStoreReadings(db, readings, readAt)
  } finally {
    db.close()
  }
  process.exit(ok ? 0 : 1)
}

// CLI only when executed directly (not when imported by tests).
const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err) => {
    console.error('[productsRun] fatal', err)
    process.exit(1)
  })
}
