// ADR-077 honesty envelope (derivation-1.1, decision E). Every derived fact artifact Render
// serves is wrapped uniformly: the unchanged computed payload (`data`), a restatement of the
// pure function's own exclusion counts (`excluded`), a restatement of its coverage counts
// (`coverage`), and a write-time timestamp (`generatedAt`). This module only defines the shape
// and construction/validation helpers — it does not know about any specific fact.

export interface ExcludedEntry {
  reason: string
  count: number
}

export interface DerivedEnvelope<T> {
  data: T
  excluded: ExcludedEntry[]
  coverage: Record<string, number>
  generatedAt: string
  // ADR-119: when the newest price behind this fact was actually SEEN in a store. Not the
  // same as `generatedAt`, which only says when the calculation ran: a nightly derive over a
  // database nobody is feeding keeps `generatedAt` fresh forever. Optional, because
  // artifacts committed before ADR-119 do not carry it.
  observedThrough?: string
}

export function wrapEnvelope<T>(
  data: T,
  excluded: ExcludedEntry[],
  coverage: Record<string, number>,
  observedThrough?: string | null,
): DerivedEnvelope<T> {
  const envelope: DerivedEnvelope<T> = {
    data,
    excluded,
    coverage,
    generatedAt: new Date().toISOString(),
  }
  if (observedThrough) envelope.observedThrough = observedThrough
  return envelope
}

// The date a price page may honestly print: the last observation when the artifact carries
// it, else the derive time (pre-ADR-119 artifacts, and the never-derived epoch fallback).
export function dataAsOf(envelope: Pick<DerivedEnvelope<unknown>, 'generatedAt' | 'observedThrough'>): string {
  const observed = envelope.observedThrough
  return typeof observed === 'string' && !Number.isNaN(Date.parse(observed))
    ? observed
    : envelope.generatedAt
}

// Structural check against the envelope's four top-level keys — accepts any well-formed
// envelope, rejects arrays, missing-key objects, and a bare (un-enveloped) report.
export function isEnvelope<T>(parsed: unknown): parsed is DerivedEnvelope<T> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
  const obj = parsed as Record<string, unknown>
  return (
    'data' in obj &&
    Array.isArray(obj.excluded) &&
    typeof obj.coverage === 'object' &&
    obj.coverage !== null &&
    !Array.isArray(obj.coverage) &&
    typeof obj.generatedAt === 'string'
  )
}
