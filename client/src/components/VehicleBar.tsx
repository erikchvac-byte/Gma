import { Button } from './ui'
import CarTypeButtons from './CarTypeButtons'
import { vehicleText, type CarTypeId, type Vehicle } from '../utils/carTypes'
import carArt from '../assets/location-icons/car.webp'

interface VehicleBarProps {
  // resolved vehicle from App (already validated by useVehicleMpg)
  vehicle: Vehicle
  onPickType: (id: CarTypeId) => void
  onOpen: () => void
}

// Persistent labeled control at the top of the feed (CAP-5), paired with LocationBar. Without a car it
// shows the four kinds to pick from in place; with one it is a single line. "Exact car" and "Change" open
// the VehicleSelector sheet (ADR-145).
export default function VehicleBar({ vehicle, onPickType, onOpen }: VehicleBarProps) {
  const summary = vehicleText(vehicle)

  return (
    <section className="gma-vehicle-bar" aria-label="Your vehicle">
      <div className="gma-vehicle-bar__row">
        <span className="gma-vehicle-bar__label">
          <img src={carArt} alt="" aria-hidden="true" width={36} height={36} className="gma-location-pin" />
          {summary ?? 'Pick your car to see the gas for each trip'}
        </span>
        <Button variant="ghost" size="sm" onClick={onOpen}>
          {summary !== null ? 'Change' : 'Exact car'}
        </Button>
      </div>
      {summary === null && <CarTypeButtons selected={null} onPick={onPickType} />}
    </section>
  )
}
