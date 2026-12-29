import type { DatabaseSync } from 'node:sqlite'
import type { Deal } from '../../client/src/types/index.js'

// ADR-148: what is kept beside the prices, for looking back later. No page reads any of it. It stands in
// products.db, so the daily copy (ADR-147) holds it too. Every table is only added to.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS store_reading (   -- one row per store and price run
  dispensaryId TEXT NOT NULL,
  readAt       TEXT NOT NULL,                -- the same moment as observation.observedAt
  status       TEXT NOT NULL,                -- whole | partial | empty | failed
  products     INTEGER,                      -- NULL when the reading failed: not known, not zero
  missed       INTEGER,                      -- menu pages known to be missing
  PRIMARY KEY (dispensaryId, readAt)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS deal_reading (    -- one row per store and deals run
  dispensaryId TEXT NOT NULL,
  readAt       TEXT NOT NULL,
  deals_json   TEXT,                         -- as posted; [] = the menu said there are none; NULL = nothing came back
  PRIMARY KEY (dispensaryId, readAt)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gas_price_week (  -- EIA, regular, Washington, dollars per gallon
  weekOf       TEXT PRIMARY KEY,             -- the Monday the price is for
  price        REAL NOT NULL,
  savedAt      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS state_file (      -- the state's own files, unchanged
  url          TEXT PRIMARY KEY,
  savedAt      TEXT NOT NULL,
  bytes        BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS county_sales (    -- one figure from one of those files
  fiscalYear   INTEGER NOT NULL,             -- July 1 of the year before to June 30
  county       TEXT NOT NULL,
  licence      TEXT NOT NULL,                -- All, Producer, Processor or Retailer: whose sales
  figure       TEXT NOT NULL,                -- the name of the column in the file
  amount       REAL NOT NULL,                -- dollars
  url          TEXT NOT NULL REFERENCES state_file(url),
  PRIMARY KEY (fiscalYear, county, licence, figure)
);
CREATE TABLE IF NOT EXISTS look_back_note (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

export function ensureLookBack(db: DatabaseSync): void {
  // For one evening (Dec 28, 2026) this table did not say whose sales a figure was. It is read from state_file again.
  if (db.prepare("SELECT 1 FROM pragma_table_info('county_sales') WHERE name = 'fiscalYear'").get() &&
    !db.prepare("SELECT 1 FROM pragma_table_info('county_sales') WHERE name = 'licence'").get()) db.exec('DROP TABLE county_sales')
  db.exec(SCHEMA)
}

export const note = (db: DatabaseSync, key: string): string | null =>
  (db.prepare('SELECT value FROM look_back_note WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
export const setNote = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare('INSERT INTO look_back_note VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// How one store's menu was read in a price run.
//   whole   every menu page we know of came in
//   partial products came in, but pages are missing or only the front page was read
//   empty   the store's menu answered and showed no products
//   failed  no answer
export interface MenuReading {
  status: 'whole' | 'partial' | 'empty' | 'failed'
  products: number | null
  missed: number | null
}

export function recordStoreReadings(db: DatabaseSync, readings: Record<string, MenuReading>, readAt: string): void {
  ensureLookBack(db)
  const add = db.prepare('INSERT OR IGNORE INTO store_reading VALUES(?, ?, ?, ?, ?)')
  inTransaction(db, () => {
    for (const [id, r] of Object.entries(readings)) add.run(id, readAt, r.status, r.products, r.missed)
  })
}

// One saved version of data.json. `savedAt` is when GitHub saved it, null when a person changed the file:
// then it says nothing about a store that wasn't read.
export interface DealsVersion {
  savedAt: string | null
  dispensaries: { id: string; lastFetchedAt?: string | null; stale?: boolean; deals: Deal[] }[]
}

// The time of a reading is the store's own lastFetchedAt, so a list that is only carried along from an
// earlier reading adds nothing. `stale` means the last try gave nothing back.
export function recordDeals(db: DatabaseSync, version: DealsVersion): number {
  const add = db.prepare('INSERT OR IGNORE INTO deal_reading VALUES(?, ?, ?)')
  let added = 0
  for (const store of version.dispensaries) {
    const readAt = store.lastFetchedAt
    // the first file of June 9 had empty stores dated at midnight sharp: made up, never read
    if (readAt && !readAt.endsWith('T00:00:00.000Z')) {
      added += Number(add.run(store.id, readAt, JSON.stringify(store.deals)).changes)
    }
    if (store.stale && version.savedAt) added += Number(add.run(store.id, version.savedAt, null).changes)
  }
  return added
}

export function recordGasPrices(db: DatabaseSync, weeks: { weekOf: string; price: number }[], savedAt: string): number {
  // EIA can correct a past week, so a different price replaces the old one
  const add = db.prepare(
    `INSERT INTO gas_price_week VALUES(?, ?, ?)
     ON CONFLICT(weekOf) DO UPDATE SET price = excluded.price, savedAt = excluded.savedAt WHERE price <> excluded.price`,
  )
  return inTransaction(db, () => weeks.reduce((n, w) => n + Number(add.run(w.weekOf, w.price, savedAt).changes), 0))
}
