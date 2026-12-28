import { describe, it, expect } from 'vitest'
import { normalizeStoreList } from './normalizeStoreList'

const store = { id: 'a', name: 'A', address: '1 Main St', city: 'Everett', zip: '98201', lat: 48, lng: -122, hours: null }
const list = (stores: unknown[]) => ({ checkedOn: '2026-12-28', counties: ['Skagit'], stores })

describe('normalizeStoreList (ADR-137)', () => {
  it('counts a list with the wrong shape as no list', () => {
    for (const raw of [undefined, null, 'x', {}, { ...list([]), stores: {} }, { ...list([]), checkedOn: 5 }])
      expect(normalizeStoreList(raw)).toBeUndefined()
  })

  it('leaves out a store without a name, place or position, and keeps the others', () => {
    const bad = [null, 7, { ...store, name: ' ' }, { ...store, address: undefined }, { ...store, lat: 'x' }, { ...store, lng: NaN }]
    expect(normalizeStoreList(list([...bad, store]))?.stores).toEqual([store])
  })

  it('counts bad hours as not known', () => {
    const day = ['08:00', '22:00']
    const good = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: ['09:00', '24:00'] }
    const hoursOf = (hours: unknown) => normalizeStoreList(list([{ ...store, hours }]))?.stores[0].hours
    expect(hoursOf(good)).toEqual(good)
    for (const hours of ['x', { ...good, sun: undefined }, { ...good, sun: ['9', '22:00'] }, { ...good, sun: ['08:00'] }])
      expect(hoursOf(hours)).toBeNull()
  })
})
