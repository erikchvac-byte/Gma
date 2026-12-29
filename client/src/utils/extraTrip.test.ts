import { describe, it, expect } from 'vitest'
import { closestStoreLine, extraGasText, extraMilesText, type ClosestStore } from './extraTrip'
import { formatGasCost, roundTripGasCost } from './gasCost'

const near: ClosestStore = { id: 'near', miles: 5, mayMissCloser: false }

describe('extraTrip (ADR-145)', () => {
  it('says how many more miles and how much more gas', () => {
    // 10 more miles, there and back = 20 miles at 25 MPG and $4.10
    expect(closestStoreLine({ id: 'far', miles: 15 }, near, 4.1, 25)).toBe(
      '10 miles farther than your closest store, about $3.28 more in gas.',
    )
  })

  it('leaves the gas out without a car or a price, and for an electric car', () => {
    expect(closestStoreLine({ id: 'far', miles: 15 }, near, 4.1, null)).toBe('10 miles farther than your closest store.')
    expect(closestStoreLine({ id: 'far', miles: 15 }, near, null, 25)).toBe('10 miles farther than your closest store.')
  })

  it('names the closest store itself, and one that is about as far', () => {
    expect(closestStoreLine({ id: 'near', miles: 5 }, near, 4.1, 25)).toBe('This is your closest store.')
    expect(closestStoreLine({ id: 'b', miles: 5 }, near, 4.1, 25)).toBe('About as far as your closest store.')
    expect(closestStoreLine({ id: 'b', miles: 5.4 }, near, 4.1, 25)).toBe('About as far as your closest store.')
  })

  it('claims only the list where a store outside it can be closer', () => {
    const edge = { ...near, mayMissCloser: true }
    expect(closestStoreLine({ id: 'near', miles: 5 }, edge, 4.1, 25)).toBe('This is the closest store on this list.')
    expect(closestStoreLine({ id: 'far', miles: 15 }, edge, null, null)).toBe('10 miles farther than the closest store on this list.')
  })

  it('counts whole miles', () => {
    expect([5.4, 5.5, 6.4, 6.6].map((m) => extraMilesText(m, 5))).toEqual([null, '1 mile farther', '1 mile farther', '2 miles farther'])
  })

  it('is the difference of the two amounts as the cards show them', () => {
    for (let miles = 5.1; miles < 60; miles += 0.37) {
      const shown = (m: number) => Number(formatGasCost(roundTripGasCost(m, 4.06, 22) as number).slice(1))
      expect(extraGasText(miles, 5, 4.06, 22)).toBe(formatGasCost(shown(miles) - shown(5)))
    }
  })

  it('never judges the drive (ADR-009)', () => {
    expect(closestStoreLine({ id: 'far', miles: 40 }, near, 4.1, 18)).not.toMatch(/worth|save|only|better/i)
  })
})
