import { useEffect, useRef, useState } from 'react'
import type { PriceDropPick } from '../types'
import { PICK_TYPES } from '../utils/pickTypes'

// Server-injected snapshot of the picks (shellRoute / ADR-092). Present only on the production
// Express shell; absent in dev and whenever the server degraded to the plain shell.
declare global {
  interface Window {
    __GMA_DROPS__?: unknown
  }
}

// ADR-131 — the products in the boxes on the store cards, chosen by the daily price calculation
// (server/utils/priceDropPicks.ts). Nothing is chosen or recalculated here. Additive and fail-soft:
// a failed request, bad JSON or an empty envelope means no boxes, never a broken feed.
const ENDPOINT = '/api/value/price-drop-picks'

interface Picks {
  picks: PriceDropPick[]
  // stores that keep their card without a posted deal (ADR-088)
  storesWithDrops: string[]
  // when the newest of these prices was seen at a store; null → no date is shown, never a wrong one
  pricesAsOf: string | null
}

export interface UsePriceDropPicksResult extends Picks {
  isLoading: boolean
  error: string | null
}

const NONE: Picks = { picks: [], storesWithDrops: [], pricesAsOf: null }

function isPrice(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}

// One pick, or null when anything the box shows is missing or makes no sense.
function validatePick(raw: unknown): PriceDropPick | null {
  if (raw === null || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.dispensaryId !== 'string' || r.dispensaryId === '') return null
  if (typeof r.productId !== 'string' || r.productId === '') return null
  if (typeof r.name !== 'string' || r.name.trim() === '') return null
  if (typeof r.category !== 'string' || !Object.hasOwn(PICK_TYPES, r.category)) return null
  if (typeof r.option !== 'string') return null
  if (!isPrice(r.currentPrice) || !isPrice(r.medianPrice)) return null
  if (typeof r.pctVsMedian !== 'number' || !(r.pctVsMedian < 0)) return null
  return {
    dispensaryId: r.dispensaryId,
    productId: r.productId,
    name: r.name,
    category: r.category as PriceDropPick['category'],
    option: r.option,
    currentPrice: r.currentPrice,
    medianPrice: r.medianPrice,
    pctVsMedian: r.pctVsMedian,
  }
}

// The newest price the picks rest on, else the time of the calculation. The epoch is the server's
// "never calculated" value and counts as no date.
function selectPricesAsOf(env: { observedThrough?: unknown; generatedAt?: unknown }): string | null {
  for (const value of [env.observedThrough, env.generatedAt]) {
    if (typeof value === 'string' && Date.parse(value) > 0) return value
  }
  return null
}

export function selectPicks(raw: unknown): Picks {
  if (raw === null || typeof raw !== 'object') return NONE
  const env = raw as { data?: unknown; observedThrough?: unknown; generatedAt?: unknown }
  if (env.data === null || typeof env.data !== 'object') return NONE
  const data = env.data as { picks?: unknown; storesWithDrops?: unknown }
  return {
    picks: Array.isArray(data.picks)
      ? data.picks.map(validatePick).filter((pick): pick is PriceDropPick => pick !== null)
      : [],
    storesWithDrops: Array.isArray(data.storesWithDrops)
      ? data.storesWithDrops.filter((id): id is string => typeof id === 'string')
      : [],
    pricesAsOf: selectPricesAsOf(env),
  }
}

export function usePriceDropPicks(): UsePriceDropPicksResult {
  // decided once at mount: with the snapshot the FIRST render already carries the boxes, so nothing
  // below them moves (ADR-092); without it → no boxes yet, and one fetch
  const [snapshot] = useState(() =>
    typeof window === 'undefined' || window.__GMA_DROPS__ === undefined
      ? null
      : selectPicks(window.__GMA_DROPS__),
  )
  const [result, setResult] = useState<Picks>(snapshot ?? NONE)
  const [isLoading, setIsLoading] = useState(snapshot === null)
  const [error, setError] = useState<string | null>(null)
  const hasSnapshot = useRef(snapshot !== null)

  useEffect(() => {
    if (hasSnapshot.current) return
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(ENDPOINT, { signal: controller.signal })
        if (!response.ok) {
          // additive surface: a failed fetch is not an app error, just no boxes
          setError(`Request failed with status ${response.status}`)
          return
        }
        setResult(selectPicks(await response.json()))
      } catch (err) {
        // an aborted fetch (unmount) is not an error and must not update state
        if (err instanceof Error && err.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Failed to load price drops')
      } finally {
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }

    void load()
    return () => controller.abort()
  }, [])

  return { ...result, isLoading, error }
}
