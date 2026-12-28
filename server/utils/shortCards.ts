import { loadStoreDirectory, type StoreDirectory } from './storeDirectory.js'
import type { ListedStore, StoreList } from '../../client/src/types/index.js'

// Opening hours nobody has checked for this long are no longer shown (ADR-137). The card then says
// "Hours not checked". To show them again: check them and set `checkedOn` in storeDirectory.json.
export const HOURS_VALID_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000

export function areHoursCurrent(directory: StoreDirectory, now: Date): boolean {
  const age = now.getTime() - Date.parse(`${directory.checkedOn}T00:00:00-08:00`)
  // a date that can't be read counts as too old
  return age <= HOURS_VALID_DAYS * DAY_MS
}

// What the short cards show of the checked store list (ADR-136, ADR-137). The working notes in the
// file (sources, licence numbers, hours from listing sites) stay on the server.
export function toStoreList(directory: StoreDirectory, now: Date): StoreList {
  const hoursValid = areHoursCurrent(directory, now)
  const stores = directory.stores
    // licensed, but there is nothing to visit yet
    .filter((s) => s.status !== 'not-open-yet')
    .map((s): ListedStore => ({
      id: s.id,
      name: s.name,
      address: s.address,
      city: s.city,
      zip: s.zip,
      lat: s.position.lat,
      lng: s.position.lng,
      ...(s.position.precision === 'approximate' && { approximate: true }),
      ...(s.status === 'unclear' && { mayBeClosed: true }),
      ...(s.phone !== undefined && { phone: s.phone }),
      ...(s.website !== undefined && { website: s.website }),
      hours: hoursValid ? s.hours : null,
      ...(s.payment !== undefined && { payment: s.payment }),
      ...(s.parking !== undefined && { parking: s.parking }),
      ...(s.wheelchairAccess !== undefined && { wheelchairAccess: s.wheelchairAccess }),
      ...(s.entrance !== undefined && { entrance: s.entrance }),
    }))
  return { checkedOn: directory.checkedOn, counties: directory.counties, stores }
}

/** Fail-soft: without the list the site shows only the deal cards, as before. */
export function readStoreList(now: Date): StoreList | undefined {
  try {
    return toStoreList(loadStoreDirectory(), now)
  } catch (err) {
    console.error('[shortCards] store list not readable:', err)
    return undefined
  }
}
