// Stores that are on the site, but whose Dutchie menu the store has stopped updating (ADR-129).
// It still answers, so the daily collection keeps reading it and stamps the old prices with
// today's date. While an id is on this list, the price calculation (deriveFactsRun) leaves the
// store out of every price file. Its page and its deals stay on the site.
//
// To bring the prices back once they come from the store's current menu: delete its line.
const OUTDATED_MENU: ReadonlySet<string> = new Set([
  // Exactly 1,016 products in every collection since 2026-10-01; before that the number changed
  // every day. The store's own site now sells through a Jane menu.
  'starbuds-bellingham',
])

export function hasOutdatedMenu(storeId: string): boolean {
  return OUTDATED_MENU.has(storeId)
}
