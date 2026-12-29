import { describe, it, expect } from 'vitest'
import express from 'express'
import request from 'supertest'
import { countyRoute, renderCountyHtml } from './countyRoute.js'
import { hoursText } from '../utils/storeHours.js'
import { storeRoute } from './storeRoute.js'
import { buildLlmsTxt, sitemapRoute } from './sitemapRoute.js'
import { renderShellBody } from '../utils/renderShellBody.js'
import { buildApiData } from '../utils/buildApiData.js'
import { countyPages, loadTowns, storesIn } from '../utils/countyStores.js'
import { loadStoreDirectory, type OpenClose, type Weekday } from '../utils/storeDirectory.js'

const app = express()
app.get('/stores/:county', countyRoute)
app.get('/store/:slug', storeRoute)
app.get('/sitemap.xml', sitemapRoute)

const directory = loadStoreDirectory()
const soon = new Date(`${directory.checkedOn}T20:00:00-08:00`)
const html = (county: string, now = soon, dir = directory) => renderCountyHtml(county, dir, loadTowns(), { now })
const ld = (text: string): Record<string, any>[] =>
  [...text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]))
const plain = (text: string) =>
  text.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

describe('GET /stores/<county> (ADR-139)', () => {
  it.each(directory.counties)('%s County: every store with its address, and every town', async (county) => {
    const res = await request(app).get(`/stores/${county.toLowerCase()}-county`)
    expect(res.status).toBe(200)
    expect(res.text).toContain(`<link rel="canonical" href="https://gmaslist.com/stores/${county.toLowerCase()}-county" />`)
    const text = plain(res.text)
    const stores = storesIn(directory, county)
    for (const s of stores) expect(text, s.id).toContain(`${s.name}: ${s.address}, ${s.city}, WA ${s.zip}`)
    for (const t of loadTowns().filter((x) => x.county === county)) expect(text).toMatch(new RegExp(`${t.name}\\*?: `))
    expect(ld(res.text)[0].itemListElement).toHaveLength(stores.length)
    expect(text).toContain('For use only by adults 21 and older')
    expect(text).toContain('not a cannabis seller')
  })

  it('answers 404 for a county that is not on the list, with links to the ones that are', async () => {
    const res = await request(app).get('/stores/king-county')
    expect(res.status).toBe(404)
    expect(res.text).toContain('href="/stores/skagit-county"')
  })

  it('says how much farther the next closest store is, in miles and gas (ADR-145)', () => {
    const gas = { lastScraperRun: '', gasPrice: 4.06, gasPriceUpdatedAt: soon.toISOString(), gasPriceWeekOf: '2026-12-21' }
    const text = plain(renderCountyHtml('Island', directory, loadTowns(), { now: soon, gas }))
    // 8.2 and 11.3 miles: 3 more, so 6 there and back at 25 MPG and $4.06
    expect(text).toContain(
      'The next closest is The Kushery - Stanwood, Stanwood: 3 miles farther, about $1.00 more in gas at 25 MPG.',
    )
    expect(text).toContain('Kaleafa - Oak Harbor, Oak Harbor: about as far.')
    expect(text).toContain("at $4.06 a gallon: Washington's average price of regular gas in the week of December 21, 2026")
    expect(text).not.toMatch(/worth it/i)
  })

  it('has miles and no gas without a current gas price', () => {
    const old = { lastScraperRun: '', gasPrice: 4.25, gasPriceUpdatedAt: '2026-06-09T00:00:00.000Z' }
    for (const options of [{ now: soon }, { now: soon, gas: old }]) {
      const text = plain(renderCountyHtml('Island', directory, loadTowns(), options))
      expect(text).toContain('Stanwood: 3 miles farther.')
      expect(text).not.toMatch(/\$|MPG|gallon/)
    }
  })

  it('links to the deals page only where there is one', async () => {
    const res = await request(app).get('/stores/skagit-county')
    expect(res.text).toContain('href="/store/happy-time-mt-vernon"')
    expect(res.text).not.toContain('href="/store/salish-coast-cannabis"')
  })

  it('says the same in the questions on the page and in the ones for machines', () => {
    for (const county of directory.counties) {
      const text = html(county)
      const faq = ld(text).find((x) => x['@type'] === 'FAQPage')!
      for (const { name, acceptedAnswer } of faq.mainEntity) {
        expect(plain(text)).toContain(name)
        expect(plain(text)).toContain(acceptedAnswer.text)
      }
    }
  })

  it('never shows hours from other sites, and shows none that are too old', () => {
    for (const county of directory.counties) {
      expect(html(county)).not.toMatch(/leafly|jointcommerce/i)
      const later = html(county, new Date(soon.getTime() + 91 * 24 * 60 * 60 * 1000))
      expect(later).not.toMatch(/open every day|open Mon|OpeningHours|open the latest/)
      expect(later).toContain('hours not checked')
    }
  })

  it('keeps hostile store text inside the page', () => {
    const bad = { ...directory, stores: directory.stores.map((s) => ({ ...s, name: '</script><script>x()</script>', website: 'javascript:x()' })) }
    const text = html('Island', soon, bad)
    expect(text).not.toContain('<script>x()')
    expect(text).not.toContain('javascript:x()"')
  })

  it('names the border and the county line where they matter', () => {
    expect(html('Whatcom')).toContain('Point Roberts has no store')
    expect(html('Snohomish')).toContain('no stores in King County')
    expect(html('Skagit')).not.toContain('King County')
  })
})

describe('hoursText', () => {
  const week = (d: OpenClose, over: Partial<Record<Weekday, OpenClose>> = {}) => ({ mon: d, tue: d, wed: d, thu: d, fri: d, sat: d, sun: d, ...over })
  it('puts days with the same hours together', () => {
    expect(hoursText(week(['08:00', '22:00']))).toBe('every day 8 AM to 10 PM')
    expect(hoursText(week(['08:00', '22:00'], { fri: ['08:00', '24:00'], sat: ['08:00', '24:00'], sun: ['12:00', '21:30'] }))).toBe(
      'Mon to Thu 8 AM to 10 PM, Fri to Sat 8 AM to midnight, Sun 12 PM to 9:30 PM',
    )
  })
})

describe('the rest of the site leads there (ADR-139)', () => {
  it('sends the four closed store pages to their county page', async () => {
    const to = { 'salish-coast-cannabis': 'skagit', 'jet-cannabis-everett': 'snohomish', 'the-vault-silvana': 'snohomish', 'remedy-tulalip': 'snohomish' }
    for (const [id, county] of Object.entries(to)) {
      const res = await request(app).get(`/store/${id}`)
      expect(res.status, id).toBe(301)
      expect(res.headers.location).toBe(`/stores/${county}-county`)
    }
    expect((await request(app).get('/store/no-such-store')).status).toBe(404)
  })

  it('lists the county pages in the sitemap and in llms.txt', async () => {
    const xml = (await request(app).get('/sitemap.xml')).text
    const llms = buildLlmsTxt([], [], countyPages())
    for (const { path } of countyPages()) {
      expect(xml).toContain(`<loc>https://gmaslist.com${path}</loc>`)
      expect(llms).toContain(`](https://gmaslist.com${path})`)
    }
  })

  it('puts every store in the home page text, with or without a deal', () => {
    const data = buildApiData()
    const body = plain(renderShellBody({ ...data, dispensaries: [] }))
    for (const s of data.storeList!.stores) expect(body, s.id).toContain(`${s.name}, ${s.address}, ${s.city}, WA ${s.zip}`)
    expect(renderShellBody(data)).toContain('href="/stores/whatcom-county"')
    const { storeList: _left, ...without } = data
    expect(renderShellBody(without)).not.toContain('legal cannabis dispensaries')
  })
})
