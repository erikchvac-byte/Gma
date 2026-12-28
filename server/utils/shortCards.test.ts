import { describe, it, expect } from 'vitest'
import { HOURS_VALID_DAYS, toStoreList } from './shortCards.js'
import { loadStoreDirectory } from './storeDirectory.js'

const directory = loadStoreDirectory()
const checked = Date.parse(`${directory.checkedOn}T12:00:00-08:00`)
const daysLater = (days: number) => new Date(checked + days * 24 * 60 * 60 * 1000)

describe('toStoreList (ADR-137)', () => {
  it('has every store except the ones that are not open yet', () => {
    const list = toStoreList(directory, daysLater(1))
    const expected = directory.stores.filter((s) => s.status !== 'not-open-yet').map((s) => s.id)
    expect(list.stores.map((s) => s.id)).toEqual(expected)
    expect(expected.length).toBeLessThan(directory.stores.length)
  })

  it('sends no working notes: sources, licence numbers, hours from other sites', () => {
    const text = JSON.stringify(toStoreList(directory, daysLater(1)))
    expect(text).not.toMatch(/leafly|jointcommerce|hoursElsewhere|hoursSource|licence|geocoder|"note"/i)
  })

  it('marks a store that may have closed and a position that is not exact', () => {
    const { stores } = toStoreList(directory, daysLater(1))
    const marked = (key: 'mayBeClosed' | 'approximate') => stores.filter((s) => s[key]).map((s) => s.id)
    expect(marked('mayBeClosed')).toEqual(directory.stores.filter((s) => s.status === 'unclear').map((s) => s.id))
    expect(marked('approximate')).toEqual(
      directory.stores.filter((s) => s.position.precision === 'approximate').map((s) => s.id),
    )
  })

  it(`shows no hours any more ${HOURS_VALID_DAYS} days after they were checked`, () => {
    const withHours = (days: number) =>
      toStoreList(directory, daysLater(days)).stores.filter((s) => s.hours !== null).length
    expect(withHours(HOURS_VALID_DAYS - 1)).toBeGreaterThan(50)
    expect(withHours(HOURS_VALID_DAYS + 1)).toBe(0)
    expect(toStoreList({ ...directory, checkedOn: 'soon' }, daysLater(1)).stores.every((s) => s.hours === null)).toBe(true)
  })
})
