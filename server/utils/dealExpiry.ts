// Server twin of the client's display expiry (client/src/utils/dealView.ts, CAP-1), so the
// server-rendered pages (/store/<id>, the crawler HTML on /) stop presenting a store's deals
// as active at the same moment the home feed does. Without it those pages kept listing
// two-month-old deals as "active today" while the feed said "No current deals" (ADR-119).
//
// Kept as a second copy because client runtime code is not importable under the server
// tsconfig; dealExpiry.test.ts fails if the two values ever differ.
export const DEAL_EXPIRY_MS = 24 * 60 * 60 * 1000

// True when a store's cached deals are too old to show as active. A missing or malformed
// timestamp is no evidence of a fresh menu, so it counts as expired; a future one (clock
// skew) counts as fresh; exactly at the limit is still active.
export function areDealsExpired(lastFetchedAt: unknown, now: Date = new Date()): boolean {
  if (typeof lastFetchedAt !== 'string' || lastFetchedAt.trim() === '') return true
  const fetchedMs = Date.parse(lastFetchedAt)
  if (Number.isNaN(fetchedMs)) return true
  return now.getTime() - fetchedMs > DEAL_EXPIRY_MS
}
