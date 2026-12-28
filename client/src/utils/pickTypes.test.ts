import { describe, it, expect } from 'vitest'
import { PICK_TYPES, picksForCard } from './pickTypes'
import type { PriceDropPick, PriceDropType } from '../types'

const pick = (category: PriceDropType): PriceDropPick => ({
  dispensaryId: 'a',
  productId: category,
  name: category,
  category,
  option: '',
  currentPrice: 1,
  medianPrice: 2,
  pctVsMedian: -0.5,
})
const all = (['Edible', 'Vaporizers', 'Flower', 'Concentrate', 'Pre-Rolls'] as const).map(pick)
const types = (selected: Parameters<typeof picksForCard>[1]) => picksForCard(all, selected).map((p) => p.category)

describe('picksForCard (ADR-131)', () => {
  it('orders the boxes: flower, pre-rolls, vapes, concentrates, edibles', () => {
    expect(types(null)).toEqual(['Flower', 'Pre-Rolls', 'Vaporizers', 'Concentrate', 'Edible'])
  })
  it('keeps only the matching box when a product button is pressed', () => {
    expect(types('vape')).toEqual(['Vaporizers'])
    expect(types('bud')).toEqual(['Flower'])
    for (const button of ['concentrate', 'dabs', 'shatter', 'diamond'] as const) expect(types(button)).toEqual(['Concentrate'])
    expect(types('glass')).toEqual([])
    expect(types('drink')).toEqual([])
  })
  it('keeps every box for a button that names a kind of deal, not a product', () => {
    for (const button of ['store-wide', 'online-order', 'price-drop', 'special-pricing'] as const)
      expect(types(button)).toHaveLength(5)
  })
  it('gives each type its own icon', () => {
    expect(new Set(Object.values(PICK_TYPES).map((t) => t.icon)).size).toBe(5)
  })
})
