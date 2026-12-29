import { useCallback } from 'react'
import { useLocalStorage } from './useLocalStorage'
import { CAR_TYPES, type CarTypeId, type Vehicle } from '../utils/carTypes'
import { isPositiveFinite } from '../utils/gasCost'

export const VEHICLE_MPG_KEY = 'gma_vehicle_mpg'
export const VEHICLE_LABEL_KEY = 'gma_vehicle_label'

export interface UseVehicleMpgResult extends Vehicle {
  setVehicle: (mpg: number, label: string) => void
  setCarType: (id: CarTypeId) => void
}

// A picked kind of car is stored as its id, so a later change of a typical figure reaches it. No typed
// name can look like one: the colon-prefixed form is only written here.
const TYPE_PREFIX = 'type:'

// Single home for the vehicle localStorage pair. Stored JSON can hold any
// shape, so both values are validated here — atomically: a usable MPG with a
// corrupt or missing label (or vice versa) returns null for both, so callers
// never see one valid half of the pair without the other
export function useVehicleMpg(): UseVehicleMpgResult {
  const [storedMpg, setStoredMpg] = useLocalStorage<number | null>(VEHICLE_MPG_KEY, null)
  const [storedLabel, setStoredLabel] = useLocalStorage<string | null>(VEHICLE_LABEL_KEY, null)

  const setVehicle = useCallback(
    (mpg: number, label: string) => {
      setStoredMpg(mpg)
      setStoredLabel(label)
    },
    [setStoredMpg, setStoredLabel],
  )

  const setCarType = useCallback(
    (id: CarTypeId) => {
      setStoredMpg(null)
      setStoredLabel(`${TYPE_PREFIX}${id}`)
    },
    [setStoredMpg, setStoredLabel],
  )

  const carType = CAR_TYPES.find((type) => storedMpg === null && storedLabel === `${TYPE_PREFIX}${type.id}`)
  if (carType !== undefined) {
    return { mpg: carType.mpg, label: carType.label, carType: carType.id, setVehicle, setCarType }
  }

  const validMpg = typeof storedMpg === 'number' && isPositiveFinite(storedMpg) ? storedMpg : null
  const validLabel = typeof storedLabel === 'string' && storedLabel !== '' ? storedLabel : null
  const hasVehicle = validMpg !== null && validLabel !== null

  return {
    mpg: hasVehicle ? validMpg : null,
    label: hasVehicle ? validLabel : null,
    carType: null,
    setVehicle,
    setCarType,
  }
}
