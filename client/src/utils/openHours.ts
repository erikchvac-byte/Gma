import type { WeekHours, Weekday } from '../types/index.js'

// The "Open until 10 PM" line on the store cards (ADR-137) and on the store pages (ADR-143, which the
// server builds with this same file). Always in the stores' own time zone, so a
// phone set to another one doesn't shift it.
const PACIFIC = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  weekday: 'short',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const WEEK: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

export interface StoreClock {
  weekday: Weekday
  // "HH:MM", so it compares with the opening hours as text
  time: string
  // many stores keep other hours on these days and few say which
  holiday: boolean
}

export function storeClock(now: Date): StoreClock {
  const parts = Object.fromEntries(PACIFIC.formatToParts(now).map((p) => [p.type, p.value]))
  const weekday = parts.weekday.toLowerCase() as Weekday
  const month = Number(parts.month)
  const day = Number(parts.day)
  const holiday =
    (month === 12 && (day === 24 || day === 25 || day === 31)) ||
    (month === 1 && day === 1) ||
    // Thanksgiving: the fourth Thursday of November
    (month === 11 && weekday === 'thu' && day >= 22 && day <= 28)
  return { weekday, time: `${parts.hour}:${parts.minute}`, holiday }
}

// "22:00" → "10 PM", "23:45" → "11:45 PM", "24:00" → "midnight"
export function clockText(time: string): string {
  const [hour, minute] = time.split(':').map(Number)
  if (hour === 24) return 'midnight'
  const minutes = minute === 0 ? '' : `:${String(minute).padStart(2, '0')}`
  return `${hour % 12 === 0 ? 12 : hour % 12}${minutes} ${hour < 12 ? 'AM' : 'PM'}`
}

// null when the hours aren't known; the caller decides what to say then.
export function openText(hours: WeekHours | null, clock: StoreClock): string | null {
  if (hours === null) return null
  if (clock.holiday) return 'Holiday hours: check first'
  const [open, close] = hours[clock.weekday]
  if (clock.time < open) return `Closed, opens ${clockText(open)}`
  if (clock.time < close) return `Open until ${clockText(close)}`
  const tomorrow = WEEK[(WEEK.indexOf(clock.weekday) + 1) % 7]
  return `Closed, opens ${clockText(hours[tomorrow][0])} tomorrow`
}
