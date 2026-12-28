// The server uses the cards' own text for "Open until 10 PM", so a page and a card can't disagree.
import { clockText, openText, storeClock } from '../../client/src/utils/openHours.js'
import { WEEKDAYS, type DirectoryStore, type Weekday } from './storeDirectory.js'

// Opening hours as text, as schema.org data and as "open now" for the county pages (ADR-139) and the
// store pages (ADR-143). Callers check areHoursCurrent() first: hours older than 90 days aren't shown.

export type Hours = NonNullable<DirectoryStore['hours']>

const DAY_NAMES: Record<Weekday, string> = {
  mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun',
}
const SCHEMA_DAYS: Record<Weekday, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
}

// ["every day 8 AM to 10 PM"] or ["Mon to Sat 8 AM to 11 PM", "Sun 9 AM to 10 PM"]
export function hoursLines(hours: Hours): string[] {
  const runs: { from: Weekday; to: Weekday; span: string }[] = []
  for (const day of WEEKDAYS) {
    const [open, close] = hours[day]
    const span = `${clockText(open)} to ${clockText(close)}`
    const last = runs.at(-1)
    if (last?.span === span) last.to = day
    else runs.push({ from: day, to: day, span })
  }
  if (runs.length === 1) return [`every day ${runs[0].span}`]
  return runs.map(({ from, to, span }) =>
    `${from === to ? DAY_NAMES[from] : `${DAY_NAMES[from]} to ${DAY_NAMES[to]}`} ${span}`)
}

export const hoursText = (hours: Hours): string => hoursLines(hours).join(', ')

export function openingHoursJsonLd(hours: Hours): Record<string, string>[] {
  return WEEKDAYS.map((day) => ({
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: SCHEMA_DAYS[day],
    opens: hours[day][0],
    closes: hours[day][1] === '24:00' ? '23:59' : hours[day][1],
  }))
}

const STEP_MS = 5 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/** From this moment on (epoch ms) the line reads `text`; '' means that nothing is known any more. */
export type StatusChange = [from: number, text: string]

// A page can stand in a cache for 5 minutes and in a phone's tab for hours, so "open now" can't be
// written into it. It gets every change of the line for the next two days instead, and a few lines of
// script show the one for the reader's own moment. All times in the list are on a 5-minute mark; a test
// in storeDirectory.test.ts holds that.
export function openStatusChanges(hours: Hours, now: Date): StatusChange[] {
  const start = Math.floor(now.getTime() / STEP_MS) * STEP_MS - 2 * STEP_MS // a phone clock a little behind
  const end = start + 48 * HOUR_MS
  const changes: StatusChange[] = []
  for (let at = start; at < end; at += STEP_MS) {
    const text = openText(hours, storeClock(new Date(at))) ?? ''
    if (changes.at(-1)?.[1] !== text) changes.push([at, text])
  }
  return [...changes, [end, '']]
}
