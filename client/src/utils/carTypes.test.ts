import { describe, it, expect } from 'vitest'
import { CAR_TYPES, vehicleText } from './carTypes'

describe('carTypes (ADR-145)', () => {
  it('has the typical figures of the source, and no gas for electric', () => {
    expect(CAR_TYPES.map(({ label, mpg }) => [label, mpg])).toEqual([
      ['Car', 28],
      ['SUV', 22],
      ['Truck', 18],
      ['Electric', null],
    ])
  })

  it('says "about" for a kind of car and not for an exact one', () => {
    expect(vehicleText({ mpg: 22, label: 'SUV', carType: 'suv' })).toBe('SUV · about 22 MPG')
    expect(vehicleText({ mpg: 32, label: '2019 Toyota Camry', carType: null })).toBe('2019 Toyota Camry · 32 MPG')
    expect(vehicleText({ mpg: null, label: null, carType: null })).toBeNull()
  })
})
