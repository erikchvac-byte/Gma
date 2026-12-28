import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every licensed or tribal cannabis store in Island, Skagit, Snohomish and Whatcom counties, whether
// or not Gmas List reads its menu (ADR-136). The short store cards show it (ADR-137, shortCards.ts).
//
// The facts live in server/data/storeDirectory.json and are changed there by hand, never by a scrape.
// A fact that nobody could confirm is null or absent. Nothing in the file is a guess.

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

/** Opening and closing time, local, 24-hour "HH:MM". Midnight at the end of the day is "24:00". */
export type OpenClose = [open: string, close: string]

export interface DirectoryStore {
  /** For a store that is or was on the site, the same id as in data.json. */
  id: string
  name: string
  address: string
  city: string
  zip: string
  county: string
  /** State licence number, null for a tribal store. */
  licence: string | null
  tribe?: string
  /**
   * listed: licensed (or tribal), and nothing found says that it isn't open.
   * not-open-yet: licensed, but not trading yet. unclear: a source says that it is closed.
   */
  status: 'listed' | 'not-open-yet' | 'unclear'
  /** approximate: right to the street or the neighbourhood, not to the house number. */
  position: { lat: number; lng: number; precision: 'address' | 'approximate'; source: string }
  phone?: string
  website?: string
  /** Only from the store's own page (hoursSource). null: not confirmed, so show no hours. */
  hours: Record<Weekday, OpenClose> | null
  hoursSource?: string
  /** What another site says, for whoever checks the hours next. Never show it as the store's hours. */
  hoursElsewhere?: string
  payment?: string
  /** Only when the store's own page says so (pricesIncludeTaxSource). Absent: not known. */
  pricesIncludeTax?: boolean
  pricesIncludeTaxSource?: string
  parking?: string
  wheelchairAccess?: boolean
  entrance?: string
  note?: string
}

export interface StoreDirectory {
  /** The day the facts were read, YYYY-MM-DD. */
  checkedOn: string
  counties: string[]
  stores: DirectoryStore[]
}

const PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'storeDirectory.json')

let cached: StoreDirectory | null = null

/** Reads the file once. It only changes with a deploy. */
export function loadStoreDirectory(): StoreDirectory {
  cached ??= JSON.parse(readFileSync(PATH, 'utf-8')) as StoreDirectory
  return cached
}
