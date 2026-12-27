import { describe, it, expect } from 'vitest'
import { isMenuUnreadable } from './unreadableMenus.js'

describe('isMenuUnreadable (ADR-121)', () => {
  it('is true for a store that left Dutchie and has no deals', () => {
    for (const id of ['jet-cannabis-everett', 'salish-coast-cannabis', 'the-vault-silvana']) {
      expect(isMenuUnreadable({ id, deals: [] })).toBe(true)
    }
  })

  it('is false as soon as such a store has deals again', () => {
    expect(isMenuUnreadable({ id: 'jet-cannabis-everett', deals: [{}] })).toBe(false)
  })

  it('is false for a store whose menu is read and is really without deals', () => {
    expect(isMenuUnreadable({ id: 'kush21-everett-evergreen', deals: [] })).toBe(false)
  })
})
