import { beforeAll, describe, expect, it } from 'vitest'
import express from 'express'
import request from 'supertest'
import { aboutRoute } from './aboutRoute.js'
import { compareCategoryRegionRoute, compareIndexRoute, compareSegmentRoute, readRegions } from './compareRoute.js'
import { countyRoute } from './countyRoute.js'
import { priceIndexRoute } from './priceIndexRoute.js'
import { sitemapRoute } from './sitemapRoute.js'
import { storeRoute } from './storeRoute.js'
import { buildApiData } from '../utils/buildApiData.js'
import { countyPath } from '../utils/countyStores.js'
import { renderShellBody } from '../utils/renderShellBody.js'
import { loadStoreDirectory } from '../utils/storeDirectory.js'
import { areHoursCurrent } from '../utils/shortCards.js'
import { storeLink } from '../utils/ssrPage.js'
import { isTakenDown } from '../utils/takenDownStores.js'

// The links between the site's own pages (ADR-141), read from the pages the server really sends, with
// the committed data. Of the home page only the text for machines is read: the rest needs the client build.

const app = express()
app.get('/about', aboutRoute)
app.get('/price-index', priceIndexRoute)
app.get('/compare', compareIndexRoute)
app.get('/compare/:category', compareSegmentRoute)
app.get('/compare/:category/:region', compareCategoryRegionRoute)
app.get('/stores/:county', countyRoute)
app.get('/store/:slug', storeRoute)
app.get('/sitemap.xml', sitemapRoute)

const pages = new Map<string, { html: string; links: string[] }>()

beforeAll(async () => {
  const sitemap = (await request(app).get('/sitemap.xml')).text
  const paths = [...sitemap.matchAll(/<loc>https:\/\/gmaslist\.com([^<]*)<\/loc>/g)].map((m) => m[1])
  for (const path of paths.filter((p) => p !== '/' && p !== '')) {
    const res = await request(app).get(path)
    expect(res.status, path).toBe(200)
    const body = res.text.slice(res.text.indexOf('<body>'))
    pages.set(path, { html: body, links: [...body.matchAll(/<a href="(\/[^"]*)"/g)].map((m) => m[1]) })
  }
})

describe('links between the pages', () => {
  it('leads only to pages the sitemap lists: no 404, no redirect, no store taken down', () => {
    for (const [path, { links }] of pages) {
      for (const link of links) expect(link === '/' || pages.has(link), `${path} -> ${link}`).toBe(true)
    }
  })

  it('/compare leads to every product type, every area and the price index', () => {
    const { links } = pages.get('/compare')!
    const { regions } = readRegions()
    expect(regions.length).toBeGreaterThan(0)
    for (const r of regions) expect(links).toContain(`/compare/${r.slug}`)
    expect(links).toContain('/price-index')
    expect(links.filter((l) => /^\/compare\/[^/]+$/.test(l)).length).toBeGreaterThan(regions.length)
  })

  it('a store named in a price row leads to its page, on every price page', () => {
    const names = buildApiData().dispensaries.map((d) => d.name)
    let rows = 0
    for (const [path, { html }] of pages) {
      if (!path.startsWith('/compare') && path !== '/price-index') continue
      for (const [, row] of html.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
        if (!/ at |cheapest on/.test(row)) continue
        const plain = row.replace(/<a [\s\S]*?<\/a>/g, '')
        for (const name of names) expect(plain, path).not.toContain(` at ${name}`)
        if (row.includes('<a href="/store/')) rows++
      }
    }
    expect(rows).toBeGreaterThan(100)
  })

  it('a page for a type in an area leads to its area', () => {
    const paths = [...pages.keys()].filter((p) => /^\/compare\/[^/]+\/[^/]+$/.test(p))
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(pages.get(path)!.links, path).toContain(`/compare/${path.split('/')[3]}`)
  })

  it('every store page shows the phone and hours of the checked list, and only those (ADR-143)', () => {
    const directory = loadStoreDirectory()
    for (const { id } of buildApiData().dispensaries) {
      const { html } = pages.get(`/store/${id}`)!
      const listed = directory.stores.find((s) => s.id === id)!
      expect(html, id).toContain('>Directions</a>')
      expect(html.includes('href="tel:'), id).toBe(listed.phone !== undefined)
      if (listed.phone !== undefined) expect(html, id).toContain(`Call ${listed.phone}</a>`)
      const hours = listed.hours !== null && areHoursCurrent(directory, new Date())
      expect(html.includes('<dt>Usual hours</dt>'), id).toBe(hours)
      expect(html.includes('Hours not checked'), id).toBe(!hours)
      expect(html, id).not.toMatch(/id="store-site"[^>]*href="https:\/\/(www\.)?dutchie\.com/)
    }
  })

  it('a store page leads to its county', () => {
    const countyOf = new Map(loadStoreDirectory().stores.map((s) => [s.id, s.county]))
    for (const { id } of buildApiData().dispensaries) {
      expect(pages.get(`/store/${id}`)!.links, id).toContain(countyPath(countyOf.get(id)!))
    }
  })

  it('the home page text leads to every store page while no store has a deal, and to none taken down', () => {
    const data = buildApiData()
    const night = { ...data, dispensaries: data.dispensaries.map((d) => ({ ...d, deals: [] })) }
    const links = [...renderShellBody(night).matchAll(/<a href="(\/[^"]*)"/g)].map((m) => m[1])
    for (const { id } of data.dispensaries) expect(links).toContain(`/store/${id}`)
    for (const link of links) expect(link === '/' || pages.has(link), link).toBe(true)
    const down = loadStoreDirectory().stores.filter((s) => isTakenDown(s.id))
    expect(down.length).toBeGreaterThan(0)
    for (const s of down) expect(renderShellBody(night)).toContain(`<li>${s.name}, ${s.address}`)
  })

  it('says 21 and older on every price page', () => {
    for (const [path, { html }] of pages) {
      if (path.startsWith('/compare') || path === '/price-index') {
        expect(html.match(/For use only by adults 21 and older\./g), path).toHaveLength(1)
      }
    }
  })
})

describe('storeLink', () => {
  it('links a store that has a page, with its name escaped', () => {
    expect(storeLink('bud-hut', new Map([['bud-hut', 'Bud <Hut> & Co']]))).toBe(
      '<a href="/store/bud-hut">Bud &lt;Hut&gt; &amp; Co</a>',
    )
  })

  it('leaves the name plain when the store has no page', () => {
    expect(storeLink('jet-cannabis-everett', readRegions().nameById)).toBe('Jet Cannabis Everett')
    expect(storeLink('bud-hut')).toBe('Bud Hut')
  })
})
