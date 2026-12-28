import type { DealIconName } from './dealIcons'
import type { DealCategory } from './dealView'
import type { PriceDropPick, PriceDropType } from '../types'

// ADR-131: the five product types that can have a box on a store card, in the order of the boxes.
// `icon` is Erik's own picture for the type: always the same one, unlike the deal icons, which rotate
// (ADR-073). `spoken` is the type in words for screen readers, because the box shows only the picture.
// `filters` are the buttons at the top of the page that mean this type.
export const PICK_TYPES: Record<
  PriceDropType,
  { icon: DealIconName; spoken: string; filters: readonly DealCategory[] }
> = {
  Flower: { icon: 'bud', spoken: 'Flower', filters: ['bud'] },
  'Pre-Rolls': { icon: 'joint-single', spoken: 'Pre-roll', filters: ['joint-single'] },
  Vaporizers: { icon: 'vape', spoken: 'Vape', filters: ['vape'] },
  Concentrate: {
    icon: 'concentrate',
    spoken: 'Concentrate',
    filters: ['concentrate', 'dabs', 'shatter', 'diamond'],
  },
  Edible: { icon: 'edible', spoken: 'Edible', filters: ['edible'] },
}

const TYPE_ORDER = Object.keys(PICK_TYPES)

// Buttons that name a kind of deal and not a product: they don't narrow the boxes.
const NOT_A_PRODUCT: readonly DealCategory[] = [
  'store-wide',
  'online-order',
  'price-drop',
  'special-pricing',
]

// One store's boxes, in type order. With a product button pressed only the box of that type stays.
export function picksForCard(picks: PriceDropPick[], selected: DealCategory | null): PriceDropPick[] {
  return picks
    .filter(
      (pick) =>
        selected === null ||
        NOT_A_PRODUCT.includes(selected) ||
        PICK_TYPES[pick.category].filters.includes(selected),
    )
    .sort((a, b) => TYPE_ORDER.indexOf(a.category) - TYPE_ORDER.indexOf(b.category))
}
