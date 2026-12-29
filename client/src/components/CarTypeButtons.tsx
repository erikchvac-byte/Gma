import { CAR_TYPES, type CarTypeId } from '../utils/carTypes'
import { Button } from './ui'

interface CarTypeButtonsProps {
  selected: CarTypeId | null
  onPick: (id: CarTypeId) => void
}

// Four kinds of car, one tap each (ADR-145). They need no outside list, so they also work while
// fueleconomy.gov is down.
export default function CarTypeButtons({ selected, onPick }: CarTypeButtonsProps) {
  return (
    <div role="group" aria-label="Kind of car" className="gma-car-types">
      {CAR_TYPES.map(({ id, label }) => (
        <Button key={id} variant="secondary" aria-pressed={selected === id} onClick={() => onPick(id)}>
          {label}
        </Button>
      ))}
    </div>
  )
}
