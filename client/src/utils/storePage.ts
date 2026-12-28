import type { ListedStore } from '../types'

// The way from a store's card to its own page on the site (ADR-143). Only a store in `dispensaries`
// has a page: that is the list storeRoute.ts serves.
export const storePagePath = (id: string): string => `/store/${encodeURIComponent(id)}`

// The deal card's link says what the page holds, and only what is known: a store without checked hours
// doesn't get "Hours" (Honest Math).
export function storePageLinkText(listed: ListedStore | undefined): string {
  const hours = listed !== undefined && listed.hours !== null
  const phone = listed?.phone !== undefined
  if (hours && phone) return 'Hours, phone and directions'
  if (hours) return 'Hours and directions'
  if (phone) return 'Phone and directions'
  return 'Address and directions'
}
