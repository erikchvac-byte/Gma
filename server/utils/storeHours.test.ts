import { describe, expect, it } from 'vitest'
import { hoursLines, openingHoursJsonLd, openStatusChanges, type Hours } from './storeHours.js'
import type { OpenClose } from './storeDirectory.js'

const week = (d: OpenClose, over: Partial<Hours> = {}): Hours => ({ mon: d, tue: d, wed: d, thu: d, fri: d, sat: d, sun: d, ...over })
const at = (iso: string) => new Date(iso).getTime()
// the line a reader sees at a moment, as storePageScript.ts picks it
const lineAt = (changes: [number, string][], iso: string) => changes.filter(([from]) => from <= at(iso)).at(-1)?.[1] ?? ''

describe('openStatusChanges (ADR-143)', () => {
  const now = new Date('2027-01-06T21:58:20-08:00') // a Wednesday, two minutes before closing
  const changes = openStatusChanges(week(['08:00', '22:00'], { fri: ['09:00', '24:00'] }), now)

  it('is right for the moment of reading, not for the moment the page was made', () => {
    expect(lineAt(changes, '2027-01-06T21:58:20-08:00')).toBe('Open until 10 PM')
    expect(lineAt(changes, '2027-01-06T22:00:00-08:00')).toBe('Closed, opens 8 AM tomorrow')
    expect(lineAt(changes, '2027-01-07T00:00:00-08:00')).toBe('Closed, opens 8 AM')
    expect(lineAt(changes, '2027-01-07T07:59:59-08:00')).toBe('Closed, opens 8 AM')
    expect(lineAt(changes, '2027-01-07T08:00:00-08:00')).toBe('Open until 10 PM')
    expect(lineAt(changes, '2027-01-08T09:00:00-08:00')).toBe('Open until midnight')
  })

  it('says nothing before it starts and after two days', () => {
    expect(lineAt(changes, '2027-01-06T21:40:00-08:00')).toBe('')
    expect(lineAt(changes, '2027-01-06T21:50:00-08:00')).toBe('Open until 10 PM')
    expect(lineAt(changes, '2027-01-08T22:00:00-08:00')).toBe('')
    expect(changes.length).toBeLessThan(12)
  })

  it('keeps the holiday line of the cards', () => {
    const eve = openStatusChanges(week(['08:00', '22:00']), new Date('2026-12-30T23:00:00-08:00'))
    expect(lineAt(eve, '2026-12-31T12:00:00-08:00')).toBe('Holiday hours: check first')
    expect(lineAt(eve, '2027-01-01T12:00:00-08:00')).toBe('Holiday hours: check first')
  })
})

describe('the hours as text and as data', () => {
  it('gives one line per run of days', () => {
    expect(hoursLines(week(['08:00', '24:00']))).toEqual(['every day 8 AM to midnight'])
    expect(hoursLines(week(['08:00', '23:00'], { sun: ['09:00', '22:00'] }))).toEqual(['Mon to Sat 8 AM to 11 PM', 'Sun 9 AM to 10 PM'])
  })

  it('gives all seven days, with midnight as 23:59', () => {
    const data = openingHoursJsonLd(week(['08:00', '24:00']))
    expect(data).toHaveLength(7)
    expect(data[0]).toEqual({ '@type': 'OpeningHoursSpecification', dayOfWeek: 'Monday', opens: '08:00', closes: '23:59' })
  })
})
