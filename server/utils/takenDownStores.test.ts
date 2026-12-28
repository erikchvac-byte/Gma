import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { isTakenDown } from './takenDownStores.js'
import { storeIds } from '../scrapers/index.js'
import { dataRoute } from '../routes/dataRoute.js'
import { storeRoute } from '../routes/storeRoute.js'
import { sitemapRoute, llmsTxtRoute } from '../routes/sitemapRoute.js'
import { compareIndexRoute, compareSegmentRoute } from '../routes/compareRoute.js'
import { readRegions } from '../routes/compareRoute.js'

const DOWN = ['jet-cannabis-everett', 'salish-coast-cannabis', 'the-vault-silvana', 'remedy-tulalip']
const dataPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/data.json')
const stored: { id: string; name: string }[] = JSON.parse(readFileSync(dataPath, 'utf-8')).dispensaries

const app = express()
app.get('/api/data', dataRoute)
app.get('/compare', compareIndexRoute)
app.get('/compare/:category', compareSegmentRoute)
app.get('/store/:slug', storeRoute)
app.get('/sitemap.xml', sitemapRoute)
app.get('/llms.txt', llmsTxtRoute)

// Against the committed data.json, so it covers the real site.
describe('stores taken off the site (ADR-124)', () => {
  it('sends their pages to the county page (ADR-139), and answers every other store page with 200', async () => {
    for (const { id } of stored) {
      const res = await request(app).get(`/store/${id}`)
      expect([id, res.status]).toEqual([id, DOWN.includes(id) ? 301 : 200])
    }
  })

  it('leaves their deals out of the data, and the stores out of the sitemap and llms.txt', async () => {
    const data = await request(app).get('/api/data')
    expect(data.body.dispensaries).toHaveLength(stored.length - DOWN.length)
    const texts = [JSON.stringify(data.body.dispensaries)]
    for (const url of ['/sitemap.xml', '/llms.txt']) texts.push((await request(app).get(url)).text)
    for (const { id, name } of stored.filter((s) => DOWN.includes(s.id))) {
      for (const text of texts) {
        expect(text).not.toContain(id)
        expect(text).not.toContain(name)
      }
    }
  })

  // Erik, 2026-12-28 (ADR-137): name, address and miles, no deals
  it('gives each of them a short card without deals', async () => {
    const { storeList } = (await request(app).get('/api/data')).body
    for (const id of DOWN) {
      const store = storeList.stores.find((s: { id: string }) => s.id === id)
      expect(store, id).toBeDefined()
      expect(store).not.toHaveProperty('deals')
    }
  })

  it('drops the cities only they are in from the area pages', () => {
    const cities = readRegions().regions.flatMap((r) => r.cities)
    expect(cities.length).toBeGreaterThan(0)
    expect(cities).not.toContain('Tulalip')
    expect(cities).not.toContain('Anacortes')
  })

  it('keeps their records and scrapers, so deleting a line brings a store back', () => {
    for (const id of DOWN) {
      expect(isTakenDown(id)).toBe(true)
      expect(stored.map((s) => s.id)).toContain(id)
      expect(storeIds).toContain(id)
    }
  })
})
