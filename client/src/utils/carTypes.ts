// The four kinds of car a visitor can pick with one tap (ADR-145). The MPG are typical figures, so they
// always show with "about"; nothing is assumed before a pick (ADR-055).
//
// Source: EPA, 2025 Automotive Trends Report (EPA-420-R-26-001, February 2026), Table 3.2, estimated
// real-world MPG, model year 2013: sedan/wagon 28.4, car SUV 24.3 and truck SUV 20.8 (together 21.8 by
// their share of production), pickup 17.5. Model year 2013 because the average car on US roads is 12.8
// years old (S&P Global Mobility, May 2025).
export type CarTypeId = 'car' | 'suv' | 'truck' | 'electric'

export interface CarType {
  id: CarTypeId
  label: string
  // null: no gas
  mpg: number | null
}

export const CAR_TYPES: readonly CarType[] = [
  { id: 'car', label: 'Car', mpg: 28 },
  { id: 'suv', label: 'SUV', mpg: 22 },
  { id: 'truck', label: 'Truck', mpg: 18 },
  { id: 'electric', label: 'Electric', mpg: null },
]

export interface Vehicle {
  // null for an electric car, and when none is set
  mpg: number | null
  // null: no vehicle set
  label: string | null
  // set when the visitor picked a kind of car, not an exact one
  carType: CarTypeId | null
}

// "SUV · about 22 MPG", "2019 Toyota Camry · 32 MPG", "Electric · no gas"; null without a vehicle
export function vehicleText({ mpg, label, carType }: Vehicle): string | null {
  if (label === null) return null
  if (mpg === null) return `${label} · no gas`
  return `${label} · ${carType === null ? '' : 'about '}${mpg} MPG`
}
