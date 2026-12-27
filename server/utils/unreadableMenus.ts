// Stores that no longer keep their menu on Dutchie, the only source Gmas List reads for them.
// Their Dutchie embed still answers, with no products and no specials, so the scrape reports a
// proven "zero specials" (ADR-083) every hour and the store reads as checked and dealless,
// while the store's own site advertises deals (ADR-121). For these ids "no deals found" means
// "not known", and the pages say so.
//
// Only an EMPTY store is affected: if a store's deals ever come back on Dutchie they show as
// usual, and its id can be deleted here. Checked by hand 2026-12-26.
const LEFT_DUTCHIE: ReadonlySet<string> = new Set([
  'jet-cannabis-everett',
  'salish-coast-cannabis',
  'the-vault-silvana',
])

export function isMenuUnreadable(store: { id: string; deals: readonly unknown[] }): boolean {
  return store.deals.length === 0 && LEFT_DUTCHIE.has(store.id)
}
