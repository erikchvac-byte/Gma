import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { atomicWriteJson } from './atomicWrite.js'
import { withDataLock } from './dataStore.js'
import { normalizeDeals } from './normalizeDeals.js'
import { STORE_ADDRESSES, VERIFIED_COORDS } from '../scripts/geocodeStores.js'
import type { ApiDataResponse, Dispensary } from '../../client/src/types/index.js'
import type { IngestEntry, IngestResult } from '../types/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_DATA_PATH = path.join(__dirname, '../data/data.json')

// The address and checked map position in geocodeStores.ts are the recorded ones (ADR-125), so
// every deals update writes them into the store's record (ADR-127). In data.json the position
// sits right under the deals, which GitHub rewrites all day. A correction made there by hand
// clashes with the next deals update; a correction made in geocodeStores.ts does not.
export function syncRecordedLocation(store: Dispensary): void {
  if (Object.hasOwn(STORE_ADDRESSES, store.id)) store.address = STORE_ADDRESSES[store.id]
  if (Object.hasOwn(VERIFIED_COORDS, store.id)) {
    store.lat = VERIFIED_COORDS[store.id].lat
    store.lng = VERIFIED_COORDS[store.id].lng
  }
}

// Push-ingest (ADR-034 Goal A): applies externally scraped deals pushed via POST
// /api/ingest into data.json. Per-dispensary last-known-good semantics — empty/invalid
// input never overwrites good data (the source is only flagged stale) — with ONE exception (ADR-083): an
// entry carrying `confirmedEmpty: true` is positive evidence the store legitimately
// has zero specials, so its deals are CLEARED and freshness advances instead of
// freezing stale forever. Only updates EXISTING dispensaries, matched by id via
// .find (never indexes by a request-supplied key → prototype-pollution safe).
// Serialized against every other data.json writer via withDataLock; published
// atomically.
export async function applyIngest(
  entries: IngestEntry[],
  dataPath: string = DEFAULT_DATA_PATH,
): Promise<Record<string, IngestResult>> {
  return withDataLock(() => {
    const file: ApiDataResponse = JSON.parse(readFileSync(dataPath, 'utf-8'))
    const results: Record<string, IngestResult> = {}
    const now = new Date().toISOString()
    let mutated = 0
    let accepted = 0

    for (const entry of entries) {
      const dispensary = file.dispensaries.find((d) => d.id === entry.dispensaryId)
      if (dispensary === undefined) {
        results[entry.dispensaryId] = 'unknown'
        continue
      }
      syncRecordedLocation(dispensary)

      // normalize at the ingestion chokepoint so
      // junk never reaches data.json or filterActiveDeals
      const deals = normalizeDeals(entry.deals)
      if (deals.length > 0) {
        dispensary.deals = deals
        dispensary.lastFetchedAt = now
        dispensary.stale = false
        results[entry.dispensaryId] = 'ok'
        accepted++
      } else if (entry.confirmedEmpty === true) {
        // ADR-083: the scraper PROVED the store has zero specials (strict `=== true`
        // — anything else from the wire is not evidence). Clearing is real data:
        // stale deals drop, freshness advances, the store reads `ok` downstream.
        dispensary.deals = []
        dispensary.lastFetchedAt = now
        dispensary.stale = false
        results[entry.dispensaryId] = 'empty'
        accepted++
      } else {
        // never overwrite good data with empty/invalid: deals + lastFetchedAt
        // intentionally untouched, source flagged stale
        dispensary.stale = true
        results[entry.dispensaryId] = 'stale'
      }
      mutated++
    }

    if (mutated > 0) {
      // refresh the run marker only when something was actually ingested, so
      // /api/data freshness reflects real data, not a rejected/empty push
      if (accepted > 0) file.meta.lastScraperRun = now
      atomicWriteJson(dataPath, file)
    }
    return results
  })
}
