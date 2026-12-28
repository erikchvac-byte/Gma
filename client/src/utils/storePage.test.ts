import { describe, expect, it } from 'vitest'
import { storePageLinkText, storePagePath } from './storePage'
import type { ListedStore, WeekHours } from '../types'

const day: [string, string] = ['08:00', '22:00']
const hours: WeekHours = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }
const store: ListedStore = { id: 'a', name: 'A', address: '1 Main St', city: 'Everett', zip: '98201', lat: 48, lng: -122, hours }

describe('storePageLinkText (ADR-143)', () => {
  it('names only what the page can show', () => {
    expect(storePageLinkText({ ...store, phone: '360-555-0100' })).toBe('Hours, phone and directions')
    expect(storePageLinkText(store)).toBe('Hours and directions')
    expect(storePageLinkText({ ...store, hours: null, phone: '360-555-0100' })).toBe('Phone and directions')
    expect(storePageLinkText({ ...store, hours: null })).toBe('Address and directions')
    expect(storePageLinkText(undefined)).toBe('Address and directions')
  })

  it('leads to the page storeRoute serves', () => {
    expect(storePagePath('kush21-everett-evergreen')).toBe('/store/kush21-everett-evergreen')
  })
})
