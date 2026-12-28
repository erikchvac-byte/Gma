import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { loadStoreDirectory, WEEKDAYS } from './storeDirectory.js'
import { STORE_ADDRESSES, inWaBounds } from '../scripts/geocodeStores.js'
import { roadDistanceMiles } from '../../client/src/utils/distance.js'
import type { Dispensary } from '../../client/src/types/index.js'

const directory = loadStoreDirectory()
const { stores } = directory
const zips = JSON.parse(
  readFileSync(new URL('../../client/src/data/zipCentroids.wa.json', import.meta.url), 'utf-8'),
) as Record<string, { lat: number; lng: number }>
const site = (
  JSON.parse(readFileSync(new URL('../data/data.json', import.meta.url), 'utf-8')) as {
    dispensaries: Dispensary[]
  }
).dispensaries

const TIME = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/

describe('storeDirectory.json', () => {
  it('has the four counties, and every store in one of them', () => {
    expect(directory.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(stores.length).toBeGreaterThanOrEqual(100)
    expect(new Set(stores.map((s) => s.county))).toEqual(new Set(directory.counties))
  })

  it('has no store twice: not by id, licence or place', () => {
    const twice = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i)
    expect(twice(stores.map((s) => s.id))).toEqual([])
    expect(twice(stores.flatMap((s) => (s.licence === null ? [] : [s.licence])))).toEqual([])
    expect(twice(stores.map((s) => `${s.address}, ${s.city}`))).toEqual([])
  })

  it('names, addresses and numbers have the right form', () => {
    for (const s of stores) {
      expect(s.id, s.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(s.name.trim(), s.id).not.toBe('')
      expect(s.address, s.id).toMatch(/^\d+ /)
      expect(s.zip, s.id).toMatch(/^98[02]\d\d$/)
      if (s.phone !== undefined) expect(s.phone, s.id).toMatch(/^\d{3}-\d{3}-\d{4}$/)
      if (s.website !== undefined) expect(s.website, s.id).toMatch(/^https?:\/\//)
      // Either a state licence or a tribe, never both and never neither.
      if (s.licence === null) expect(s.tribe, s.id).toBeTruthy()
      else {
        expect(s.licence, s.id).toMatch(/^\d{6}$/)
        expect(s.tribe, s.id).toBeUndefined()
      }
    }
  })

  it('every position is in Washington and near the store\'s own ZIP code', () => {
    for (const s of stores) {
      const { lat, lng } = s.position
      expect(inWaBounds(lat, lng), s.id).toBe(true)
      const zip = zips[s.zip]
      expect(zip, `${s.id}: ZIP ${s.zip}`).toBeDefined()
      expect(roadDistanceMiles(lat, lng, zip!.lat, zip!.lng), s.id).toBeLessThan(15)
    }
  })

  it('hours cover the whole week, run forward, and say which page they came from', () => {
    for (const s of stores) {
      if (s.hours === null) {
        expect(s.hoursSource, s.id).toBeUndefined()
        continue
      }
      expect(s.hoursSource, s.id).toMatch(/^https?:\/\//)
      expect(s.hoursSource, s.id).not.toMatch(/leafly|weedmaps|jointcommerce|google/i)
      expect(s.hoursElsewhere, s.id).toBeUndefined()
      expect(Object.keys(s.hours), s.id).toEqual([...WEEKDAYS])
      for (const day of WEEKDAYS) {
        const [open, close] = s.hours[day]
        // openStatusChanges() looks for changes on these marks only (ADR-143)
        expect(Number(open.slice(3)) % 5 + Number(close.slice(3)) % 5, s.id).toBe(0)
        expect(open, `${s.id} ${day}`).toMatch(TIME)
        expect(close, `${s.id} ${day}`).toMatch(TIME)
        expect(open < close, `${s.id} ${day}`).toBe(true)
        // State rule for licensed stores: no sales between midnight and 8 AM.
        if (s.licence !== null) expect(open >= '08:00', `${s.id} ${day}`).toBe(true)
      }
    }
  })

  it('agrees with the site on every store that data.json also has', () => {
    const byId = new Map(stores.map((s) => [s.id, s]))
    for (const store of site) {
      const entry = byId.get(store.id)
      expect(entry, store.id).toBeDefined()
      expect(entry!.name).toBe(store.name)
      expect(`${entry!.address}, ${entry!.city}, WA ${entry!.zip}`).toBe(STORE_ADDRESSES[store.id])
      expect(entry!.position.lat).toBeCloseTo(store.lat!, 4)
      expect(entry!.position.lng).toBeCloseTo(store.lng!, 4)
    }
  })
})
