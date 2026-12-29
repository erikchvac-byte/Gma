import { formatGasCost, roundTripGasCost } from './gasCost.js'

// How much farther a store is than the closest one, and what the extra miles cost in gas (ADR-145).
// The county pages use the same functions, so a card and a page never disagree.

// "10 miles farther", or null when it is about as far
export function extraMilesText(miles: number, closestMiles: number): string | null {
  const extra = Math.round(miles - closestMiles)
  return extra >= 1 ? `${extra} ${extra === 1 ? 'mile' : 'miles'} farther` : null
}

// Gas for the extra miles, there and back: "$3.28", or null. The difference of the two amounts as they are
// shown, so it adds up on the cards.
export function extraGasText(miles: number, closestMiles: number, gasPrice: number, mpg: number): string | null {
  const [cost, closest] = [miles, closestMiles].map((m) => roundTripGasCost(m, gasPrice, mpg))
  if (cost === null || closest === null) return null
  const cents = Math.round(cost * 100) - Math.round(closest * 100)
  return cents > 0 ? formatGasCost(cents / 100) : null
}

export interface ClosestStore {
  id: string
  miles: number
  // a store that isn't on this list may be closer
  mayMissCloser: boolean
}

// The line on a store's card. Facts only: no word on whether the drive is worth it (ADR-009).
export function closestStoreLine(
  store: { id: string; miles: number },
  closest: ClosestStore,
  gasPrice: number | null,
  mpg: number | null,
): string {
  const name = closest.mayMissCloser ? 'the closest store on this list' : 'your closest store'
  if (store.id === closest.id) return `This is ${name}.`
  const miles = extraMilesText(store.miles, closest.miles)
  if (miles === null) return `About as far as ${name}.`
  const gas =
    gasPrice === null || mpg === null ? null : extraGasText(store.miles, closest.miles, gasPrice, mpg)
  return `${miles} than ${name}${gas === null ? '' : `, about ${gas} more in gas`}.`
}
