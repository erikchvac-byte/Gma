import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'

// The committed data files decide the answer, so the clock is set relative to them.
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, readFileSync: vi.fn(fs.readFileSync) }
})
import { readFileSync } from 'node:fs'
import { dealsStatusRoute, pricesStatusRoute } from './statusRoute.js'

const app = express()
app.get('/status/deals', dealsStatusRoute)
app.get('/status/prices', pricesStatusRoute)

const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 27, 11) // 3 AM Pacific
const old = (hours: number) => new Date(NOW - hours * HOUR).toISOString()

function serve(dealHours: number, priceHours: number) {
  vi.mocked(readFileSync).mockImplementation(((file: string) => {
    if (String(file).endsWith('data.json')) {
      return JSON.stringify({ meta: {}, dispensaries: [{ id: 'a', lastFetchedAt: old(dealHours), deals: [{}] }] })
    }
    return JSON.stringify({ data: {}, excluded: [], coverage: {}, generatedAt: old(0), observedThrough: old(priceHours) })
  }) as never)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(readFileSync).mockReset()
})

describe('GET /status/deals and /status/prices', () => {
  it('answers 200 while the data is current', async () => {
    serve(1, 10)
    const deals = await request(app).get('/status/deals')
    expect(deals.status).toBe(200)
    expect(deals.body.ok).toBe(true)
    expect(deals.headers['cache-control']).toBe('no-store')
    expect(deals.headers['x-robots-tag']).toBe('noindex')
    expect((await request(app).get('/status/prices')).status).toBe(200)
  })

  it('answers 503 for the one that is old, and only for that one', async () => {
    serve(13, 10)
    expect((await request(app).get('/status/deals')).status).toBe(503)
    expect((await request(app).get('/status/prices')).status).toBe(200)

    // A nightly calculation over old prices keeps generatedAt fresh; observedThrough decides.
    serve(1, 100)
    expect((await request(app).get('/status/deals')).status).toBe(200)
    const prices = await request(app).get('/status/prices')
    expect(prices.status).toBe(503)
    expect(prices.body.message).toContain('4 days ago')
  })

  it('answers HEAD, which monitors use, with the same status', async () => {
    serve(13, 100)
    expect((await request(app).head('/status/deals')).status).toBe(503)
    expect((await request(app).head('/status/prices')).status).toBe(503)
  })

  it('answers 503, never a crash, when a file cannot be read', async () => {
    vi.mocked(readFileSync).mockImplementation((() => 'not json') as never)
    expect((await request(app).get('/status/deals')).status).toBe(503)
    expect((await request(app).get('/status/prices')).status).toBe(503)
  })
})
