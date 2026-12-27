import { isMenuUnreadable } from './unreadableMenus.js'
import type { Dispensary } from '../../client/src/types/index.js'

// ADR-122: is the data the site is serving RIGHT NOW still being refreshed? Answered by the
// web server itself, so the answer depends on neither of the two machines that feed it
// (GitHub Actions for deals, Q for prices): when one of them stops, its dates stop moving here.
// Pure functions; the routes in statusRoute.ts turn the verdict into an HTTP status that an
// outside monitor can watch.

const HOUR_MS = 60 * 60 * 1000
// A date at or before this means "never collected" (the seed's epoch date), as in alertGate.
const REAL_DATES_SINCE_MS = Date.UTC(2020, 0, 1)

// The deal scrape runs hourly and the pages stop showing a store's deals after 24 hours
// (DEAL_EXPIRY_MS), so half of that leaves time to act before the site goes empty.
export const DEALS_OLD_AFTER_MS = 12 * HOUR_MS
// Prices are collected nightly on a home PC. Three days lets the PC be off for a night or two
// without an alarm.
export const PRICES_OLD_AFTER_MS = 72 * HOUR_MS

// Stores whose deals cannot be collected for a known reason. They would hold the alarm on and
// hide a real stop, so they are not counted. Remedy Tulalip: its site shows automated visitors a
// verification page; the store's permission is needed (ADR-119). Remove it when it is read again.
const NOT_WATCHED: ReadonlySet<string> = new Set(['remedy-tulalip'])

export interface FreshnessReport {
  ok: boolean
  message: string
  // The date the verdict rests on: the newest deal check, or the prices' last-seen date.
  asOf: string | null
  ageHours: number | null
  // Deals only: watched stores not checked within the limit, named so a partial stop is visible.
  oldStores?: string[]
}

type StoreCheck = Pick<Dispensary, 'id' | 'lastFetchedAt' | 'deals'>

function hoursSince(ms: number, nowMs: number): number {
  return Math.round(((nowMs - ms) / HOUR_MS) * 10) / 10
}

function pacificHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now),
  )
}

// Not ok when more than half of the watched stores have not been checked within the limit. One
// store going dark does not count: a monitor that is already "down" sends no second alert, so a
// single dead store would hide a complete stop. It is listed in `oldStores` instead.
//
// A check that finds "no specials" also moves the date (ADR-083). Overnight that is normal, since
// the stores are closed. From noon to 8 PM Pacific, when they are all open, no deal at ANY watched
// store means the menus are no longer being read, however fresh the dates are.
export function dealsFreshness(stores: readonly StoreCheck[], now: Date = new Date()): FreshnessReport {
  const watched = stores.filter((s) => !NOT_WATCHED.has(s.id) && !isMenuUnreadable(s))
  const nowMs = now.getTime()
  const checked = watched.map((s) => ({ id: s.id, ms: Date.parse(s.lastFetchedAt) }))
  const seen = checked.filter((s) => !Number.isNaN(s.ms) && s.ms >= REAL_DATES_SINCE_MS)
  if (seen.length === 0) {
    return { ok: false, message: 'No store has a deal date.', asOf: null, ageHours: null, oldStores: checked.map((s) => s.id) }
  }

  const newestMs = Math.max(...seen.map((s) => s.ms))
  const oldStores = checked
    .filter((s) => !(nowMs - s.ms <= DEALS_OLD_AFTER_MS)) // an unreadable date (NaN) counts as old
    .map((s) => s.id)
  const base = { asOf: new Date(newestMs).toISOString(), ageHours: hoursSince(newestMs, nowMs), oldStores }

  if (oldStores.length * 2 > watched.length) {
    return {
      ...base,
      ok: false,
      message: `Deals are old: ${oldStores.length} of ${watched.length} stores have not been checked for ${DEALS_OLD_AFTER_MS / HOUR_MS} hours.`,
    }
  }
  const hour = pacificHour(now)
  if (hour >= 12 && hour < 20 && watched.every((s) => s.deals.length === 0)) {
    return { ...base, ok: false, message: 'The stores are being checked, but no store has a single deal during open hours.' }
  }
  return { ...base, ok: true, message: `Deals are current: ${watched.length - oldStores.length} of ${watched.length} stores checked recently.` }
}

// `dates` holds the "prices last seen" date of each served price file (dataAsOf). The OLDEST one
// decides: every file comes from the same nightly run, so one that lags has stopped publishing.
export function pricesFreshness(dates: readonly string[], now: Date = new Date()): FreshnessReport {
  const times = dates.map((d) => Date.parse(d))
  if (times.length === 0 || times.some((t) => Number.isNaN(t) || t < REAL_DATES_SINCE_MS)) {
    return { ok: false, message: 'The price files are missing or carry no date.', asOf: null, ageHours: null }
  }
  const oldestMs = Math.min(...times)
  const ageHours = hoursSince(oldestMs, now.getTime())
  const asOf = new Date(oldestMs).toISOString()
  if (now.getTime() - oldestMs > PRICES_OLD_AFTER_MS) {
    return { ok: false, message: `Prices are old: last seen in stores ${Math.floor(ageHours / 24)} days ago.`, asOf, ageHours }
  }
  return { ok: true, message: 'Prices are current.', asOf, ageHours }
}
