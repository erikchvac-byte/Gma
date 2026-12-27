import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { areDealsExpired, DEAL_EXPIRY_MS } from './dealExpiry.js'

const now = new Date('2026-12-27T00:00:00Z')
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

describe('areDealsExpired (server twin of the client rule)', () => {
  it('keeps deals up to the limit and expires them after it', () => {
    expect(areDealsExpired(ago(DEAL_EXPIRY_MS), now)).toBe(false)
    expect(areDealsExpired(ago(DEAL_EXPIRY_MS + 1), now)).toBe(true)
    expect(areDealsExpired(ago(-60_000), now)).toBe(false)
  })

  it('treats a missing or malformed timestamp as expired', () => {
    for (const bad of [undefined, null, '', '  ', 'soon', 5]) expect(areDealsExpired(bad, now)).toBe(true)
  })

  it('has the same limit as the client', () => {
    const file = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../client/src/utils/dealView.ts',
    )
    const m = readFileSync(file, 'utf-8').match(/export const DEAL_EXPIRY_MS = ([\d* ]+)/)
    expect(m).not.toBeNull()
    const client = m![1].split('*').reduce((product, n) => product * Number(n), 1)
    expect(client).toBe(DEAL_EXPIRY_MS)
  })
})
