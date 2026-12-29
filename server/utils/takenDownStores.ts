// Stores whose menus Gmas List cannot read, taken off the site by Erik's decision (ADR-124).
// This list is the only switch. While an id is on it:
// - buildApiData leaves the store out, and with it the home page, /store/<id> (redirects to its county page, ADR-139), the sitemap,
//   llms.txt, /api/data and the city names on the area pages;
// - the nightly price calculation (deriveFactsRun) leaves its products out of every price file;
// - /status/deals does not watch it (dataFreshness).
// The store still has a short card with its name, address and miles (ADR-137), by Erik's decision of
// December 28, 2026. That card comes from storeDirectory.json and shows no deals or prices.
// The hourly deal scrape and the nightly price scrape still try these stores, and data.json keeps
// their records, so nothing has to be added again to bring one back.
//
// To bring a store back once its menu can be read: delete its line. Its deals return with the next
// deploy, its prices with the next nightly calculation.
const TAKEN_DOWN: ReadonlySet<string> = new Set([
  'jet-cannabis-everett', // its Dutchie menu is empty (ADR-121)
  'salish-coast-cannabis', // same
  'the-vault-silvana', // same
  'remedy-tulalip', // its site shows automated visitors a check; needs the store's permission (ADR-119)
])

// Their old pages are among the addresses the search engines are told about (ADR-146).
export const takenDownStoreIds = (): string[] => [...TAKEN_DOWN]

export function isTakenDown(storeId: string): boolean {
  return TAKEN_DOWN.has(storeId)
}
