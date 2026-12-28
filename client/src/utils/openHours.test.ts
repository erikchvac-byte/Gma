import { describe, it, expect } from 'vitest'
import { openText, storeClock } from './openHours'
import type { WeekHours } from '../types'

const week = (open: string, close: string, over: Partial<WeekHours> = {}): WeekHours => ({
  mon: [open, close], tue: [open, close], wed: [open, close], thu: [open, close],
  fri: [open, close], sat: [open, close], sun: [open, close],
  ...over,
})
// Pacific wall clock in winter (UTC-8)
const at = (local: string) => storeClock(new Date(`${local}:00-08:00`))

describe('openText (ADR-137)', () => {
  const hours = week('08:00', '22:00', { sun: ['09:00', '21:30'] })

  it('says until when a store is open, or when it opens', () => {
    expect(openText(hours, at('2027-01-06T07:59'))).toBe('Closed, opens 8 AM')
    expect(openText(hours, at('2027-01-06T08:00'))).toBe('Open until 10 PM')
    expect(openText(hours, at('2027-01-06T21:59'))).toBe('Open until 10 PM')
    expect(openText(hours, at('2027-01-06T22:00'))).toBe('Closed, opens 8 AM tomorrow')
  })

  it('uses the hours of the right day', () => {
    // Saturday night: tomorrow is Sunday
    expect(openText(hours, at('2027-01-09T23:00'))).toBe('Closed, opens 9 AM tomorrow')
    expect(openText(hours, at('2027-01-10T12:00'))).toBe('Open until 9:30 PM')
    // Sunday night: tomorrow is Monday, over the end of the week
    expect(openText(hours, at('2027-01-10T22:00'))).toBe('Closed, opens 8 AM tomorrow')
  })

  it('knows midnight at both ends of the day', () => {
    const late = week('08:05', '24:00')
    expect(openText(late, at('2027-01-06T23:59'))).toBe('Open until midnight')
    expect(openText(late, at('2027-01-07T00:00'))).toBe('Closed, opens 8:05 AM')
  })

  it('goes by Pacific time, summer time included', () => {
    // 05:30 UTC on July 8 is 10:30 PM on July 7 in Washington
    expect(storeClock(new Date('2027-07-08T05:30:00Z'))).toEqual({ weekday: 'wed', time: '22:30', holiday: false })
  })

  it('does not trust the usual hours on holidays', () => {
    for (const day of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-11-25'])
      expect(openText(hours, at(`${day}T12:00`)), day).toBe('Holiday hours: check first')
    for (const day of ['2026-12-30', '2027-01-02', '2027-11-18', '2027-11-26'])
      expect(openText(hours, at(`${day}T12:00`)), day).toBe('Open until 10 PM')
  })

  it('says nothing when the hours are not known', () => {
    expect(openText(null, at('2027-01-06T12:00'))).toBeNull()
  })
})
