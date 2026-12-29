import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import VehicleBar from './VehicleBar'
import type { Vehicle } from '../utils/carTypes'

const none: Vehicle = { mpg: null, label: null, carType: null }
const camry: Vehicle = { mpg: 32, label: '2019 Toyota Camry', carType: null }

function renderBar(vehicle: Vehicle) {
  const onOpen = vi.fn()
  const onPickType = vi.fn()
  render(<VehicleBar vehicle={vehicle} onPickType={onPickType} onOpen={onOpen} />)
  return { onOpen, onPickType }
}

describe('VehicleBar', () => {
  it('offers the four kinds of car in place when none is set (ADR-145)', () => {
    const { onPickType } = renderBar(none)

    expect(screen.getByRole('region', { name: 'Your vehicle' })).toBeInTheDocument()
    expect(screen.getByText('Pick your car to see the gas for each trip')).toBeInTheDocument()
    const kinds = screen.getByRole('group', { name: 'Kind of car' })
    expect([...kinds.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Car', 'SUV', 'Truck', 'Electric'])

    fireEvent.click(screen.getByRole('button', { name: 'SUV' }))
    expect(onPickType).toHaveBeenCalledExactlyOnceWith('suv')
  })

  it.each<[string, Vehicle]>([
    ['2019 Toyota Camry · 32 MPG', camry],
    ['SUV · about 22 MPG', { mpg: 22, label: 'SUV', carType: 'suv' }],
    ['Electric · no gas', { mpg: null, label: 'Electric', carType: 'electric' }],
  ])('is one line, "%s", once a car is set', (text, vehicle) => {
    renderBar(vehicle)

    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()
  })

  it.each<[string, Vehicle]>([
    ['Exact car', none],
    ['Change', camry],
  ])('"%s" opens the sheet', (name, vehicle) => {
    const { onOpen } = renderBar(vehicle)
    fireEvent.click(screen.getByRole('button', { name }))
    expect(onOpen).toHaveBeenCalledOnce()
  })
})
