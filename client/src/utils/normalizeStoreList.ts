import type { ListedStore, StoreList, WeekHours } from '../types'

// The check for the store list at the fetch boundary, beside normalizeDispensaries. A list with the
// wrong shape counts as no list; one bad store is left out; bad hours count as not known.
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const TIME = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

function validHours(raw: unknown): WeekHours | null {
  if (raw === null || typeof raw !== 'object') return null
  const week = raw as Record<string, unknown>
  const ok = DAYS.every((day) => {
    const span = week[day]
    return Array.isArray(span) && span.length === 2 && span.every((t) => isText(t) && TIME.test(t))
  })
  return ok ? (raw as WeekHours) : null
}

export function normalizeStoreList(raw: unknown): StoreList | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const { checkedOn, counties, stores } = raw as Record<string, unknown>
  if (!isText(checkedOn) || !Array.isArray(counties) || !Array.isArray(stores)) return undefined
  const kept = stores
    .filter((item): item is ListedStore => {
      if (item === null || typeof item !== 'object') return false
      const s = item as Record<string, unknown>
      return (
        [s.id, s.name, s.address, s.city, s.zip].every(isText) &&
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lng)
      )
    })
    .map((store) => ({ ...store, hours: validHours(store.hours) }))
  return { checkedOn, counties: counties.filter(isText), stores: kept }
}
