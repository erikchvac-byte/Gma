import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { INDEXNOW_KEY, INDEXNOW_KEY_PATH, indexNowKeyRoute } from '../utils/indexNow.js'
import { takenDownStoreIds } from '../utils/takenDownStores.js'
import { EMPTY_STATE, pageVersion, readAnswer, readerLines, sitemapPaths, tell, type TellState, type Tools } from './tellSearchEngines.js'

// ADR-146. Nothing here reaches a real address: every request goes to the made-up site below.
const SITE = 'https://gmaslist.com'
const page = (title: string, lines: string[]) =>
  `<html><head><title>${title}</title><script>var t=1</script></head><body>${lines.map((l) => `<p>${l}</p>`).join('')}<script>x()</script></body></html>`

interface World { pages: Record<string, string | number>; key?: string; bing?: number | 'down'; at?: string }

function site(world: World) {
  const sent: { url: string; body: { host: string; key: string; keyLocation: string; urlList: string[] } }[] = []
  let waits = 0
  const tools: Tools = {
    now: () => new Date(world.at ?? '2026-12-29T20:47:00Z'),
    wait: async () => void waits++,
    fetch: async (url, init) => {
      if (init?.method === 'POST') {
        if (world.bing === 'down') throw new Error('no answer')
        sent.push({ url, body: JSON.parse(String(init.body)) })
        return new Response('', { status: world.bing ?? 200 })
      }
      expect(url.startsWith(SITE)).toBe(true)
      const p = url.slice(SITE.length)
      if (p === INDEXNOW_KEY_PATH) return new Response(world.key ?? INDEXNOW_KEY)
      if (p === '/sitemap.xml') {
        const listed = Object.keys(world.pages).filter((k) => typeof world.pages[k] === 'string')
        return new Response(listed.map((k) => `<loc>${SITE}${k}</loc>`).join(''))
      }
      const held = world.pages[p] ?? 404
      if (typeof held === 'string') return new Response(held)
      return new Response(null, { status: held, headers: held < 400 ? { location: '/stores/skagit-county' } : {} })
    },
  }
  return { tools, sent, waits: () => waits }
}

const HOME = page('Home', ['50% OFF STOREWIDE'])
const PRICES = page('Prices', ['Wedding Cake (1g): $5.00 at Happy Time', 'Updated December 28, 2026', '610 same-product comparisons across 12 stores'])
const told = (pages: Record<string, string>, toldOn = '2026-12-28'): TellState => ({
  ...EMPTY_STATE,
  lastAccepted: '2026-12-28T20:47:00Z',
  pages: {
    ...Object.fromEntries(takenDownStoreIds().map((id) => [`/store/${id}`, { version: 'gone', toldOn }])),
    ...Object.fromEntries(Object.entries(pages).map(([p, html]) => [p, { version: pageVersion(html), toldOn }])),
  },
})

describe('what counts as a change for a reader', () => {
  const same = (a: string, b: string) => expect(pageVersion(page('T', [a]))).toBe(pageVersion(page('T', [b])))
  const differs = (a: string, b: string) => expect(pageVersion(page('T', [a]))).not.toBe(pageVersion(page('T', [b])))

  it('leaves out dates, totals and the weekly gas price', () => {
    same('As of December 28, 2026, Hangar 420 has 1 active deal.', 'As of January 3, 2027, Hangar 420 has 2 active deals.')
    same('Data of 2026-12-28T19:06:00.000Z', 'Data of 2026-12-29')
    same('611 same-product comparisons across 13 stores', '610 same-product comparisons across 12 stores')
    same('cheapest on 100 of its 207 compared products', 'cheapest on 99 of its 210 compared products')
    same('98 of these 119 products are sold here. Showing the 100 lowest-priced of 119.', '99 of these 114 products are sold here. Showing the 100 lowest-priced of 114.')
    same('drawn from 22,062 current product listings', 'drawn from 21072 current product listings')
    same('12 miles farther, about $3.99 more in gas at 25 MPG', '12 miles farther, about $4.05 more in gas at 25 MPG')
    same('at $4.06 a gallon: the average in the week of December 21, 2026', 'at $4.11 a gallon: the average in the week of December 28, 2026')
  })

  it('sees prices, products, deals, addresses, hours and miles', () => {
    differs('Wedding Cake (1g): $5.00 at Happy Time', 'Wedding Cake (1g): $4.00 at Happy Time')
    differs('30% OFF STOREWIDE', '50% OFF STOREWIDE')
    differs('200 Suzanne Ln, Mount Vernon', '210 Suzanne Ln, Mount Vernon')
    differs('open every day 8 AM to 11 PM', 'open every day 8 AM to 10 PM')
    differs('12 miles farther, about $3.99 more in gas at 25 MPG', '9 miles farther, about $3.99 more in gas at 25 MPG')
    expect(pageVersion(page('Old title', []))).not.toBe(pageVersion(page('New title', [])))
  })

  it('leaves out scripts and the order of the lines', () => {
    expect(readerLines(page('T', ['b', 'a', 'a']))).toEqual(['T', 'a', 'b'])
  })
})

describe('telling Bing', () => {
  it('tells every page and the moved ones the first time, with the key and where it stands', async () => {
    const [firstDown] = takenDownStoreIds()
    const { tools, sent } = site({ pages: { '/': HOME, '/price-index': PRICES, [`/store/${firstDown}`]: 301 } })
    const state = await tell(EMPTY_STATE, tools)
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://www.bing.com/indexnow')
    expect(sent[0].body).toMatchObject({ host: 'gmaslist.com', key: INDEXNOW_KEY, keyLocation: SITE + INDEXNOW_KEY_PATH })
    expect(sent[0].body.urlList).toEqual([`${SITE}/`, `${SITE}/price-index`, ...takenDownStoreIds().map((id) => `${SITE}/store/${id}`)])
    expect(state).toMatchObject({ lookedOn: '2026-12-29', problem: null, runs: [{ answer: '200' }] })
    expect(state.pages[`/store/${firstDown}`].version).toBe('leads to /stores/skagit-county')
  })

  it('sends nothing when only a date or a total moved', async () => {
    const today = PRICES.replace('December 28', 'December 29').replace('610', '604')
    const { tools, sent } = site({ pages: { '/': HOME, '/price-index': today } })
    const state = await tell(told({ '/': HOME, '/price-index': PRICES }), tools)
    expect(sent).toEqual([])
    expect(state).toMatchObject({ lookedOn: '2026-12-29', runs: [{ answer: 'nothing changed', told: [] }] })
  })

  it('sends only the page that changed, and a removed page once', async () => {
    const world = { pages: { '/': HOME, '/price-index': PRICES.replace('$5.00', '$4.00'), '/store/old': 404 }, at: '2026-12-29T20:47:00Z' }
    const before = told({ '/': HOME, '/price-index': PRICES, '/store/old': HOME })
    const first = site(world)
    const state = await tell(before, first.tools)
    expect(first.sent[0].body.urlList).toEqual([`${SITE}/price-index`, `${SITE}/store/old`])

    const nextDay = site({ ...world, at: '2026-12-30T20:47:00Z' })
    await tell(state, nextDay.tools)
    expect(nextDay.sent).toEqual([])
  })

  it('tells an address at most once a day, and the change of that day the next day', async () => {
    const pages = { '/': page('Home', ['another deal']) }
    const evening = site({ pages, at: '2026-12-30T03:00:00Z' }) // still December 29 in Washington
    const state = await tell(told({ '/': HOME }, '2026-12-29'), evening.tools)
    expect(evening.sent).toEqual([])
    const nextDay = site({ pages, at: '2026-12-30T20:47:00Z' })
    await tell(state, nextDay.tools)
    expect(nextDay.sent[0].body.urlList).toEqual([`${SITE}/`])
  })

  it('leaves out a page that does not open right now', async () => {
    const { tools, sent } = site({ pages: { '/': page('Home', ['new deal']), '/about': 503 } })
    const state = await tell(told({ '/': HOME, '/about': HOME }), tools)
    expect(sent[0].body.urlList).toEqual([`${SITE}/`])
    expect(state.pages['/about'].version).toBe(pageVersion(HOME))
  })

  it('sends nothing when most of the site is gone at once', async () => {
    const names = ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h']
    const { tools, sent } = site({ pages: { '/': HOME } })
    const state = await tell(told(Object.fromEntries([['/', HOME], ...names.map((n) => [n, HOME])])), tools)
    expect(sent).toEqual([])
    expect(state.problem).toContain('8 pages')
  })

  it('waits for the key file and gives up without sending', async () => {
    const { tools, sent, waits } = site({ pages: { '/': HOME }, key: '<html>the app</html>' })
    const state = await tell(EMPTY_STATE, tools)
    expect(sent).toEqual([])
    expect(waits()).toBe(29)
    expect(state).toMatchObject({ lookedOn: null, runs: [{ answer: 'the key file is not on the site' }] })
  })

  it('remembers nothing as told when Bing does not accept it, so it is tried again', async () => {
    for (const bing of [403, 429, 'down'] as const) {
      const before = told({ '/': HOME })
      const state = await tell(before, site({ pages: { '/': page('Home', ['new']) }, bing }).tools)
      expect(state.pages).toEqual(before.pages)
      expect(state.lookedOn).toBeNull()
      // only a refusal needs a repair; busy or out of reach passes
      expect(state.problem === null).toBe(bing !== 403)
    }
  })

  it('calls it a problem when nothing got through for more than a week', async () => {
    const world: World = { pages: { '/': page('Home', ['new']) }, bing: 429, at: '2027-01-05T20:47:00Z' }
    expect((await tell(told({ '/': HOME }), site(world).tools)).problem).toContain('more than a week')
  })

  it('knows the answers', () => {
    expect([200, 202].map((s) => readAnswer(s).accepted)).toEqual([true, true])
    expect([400, 403, 422].map((s) => readAnswer(s).repair !== null)).toEqual([true, true, true])
    expect(readAnswer(429)).toEqual({ accepted: false, repair: null })
  })

  it('takes only addresses of this site from the page list', () => {
    expect(sitemapPaths(`<loc>${SITE}/</loc><loc>${SITE}/about</loc><loc>https://gmaslist.com.example/x</loc>`)).toEqual(['/', '/about'])
  })
})

describe('the key file', () => {
  it('answers with the key as plain text, and the key fits the rules', async () => {
    const app = express()
    app.get(INDEXNOW_KEY_PATH, indexNowKeyRoute)
    const res = await request(app).get(INDEXNOW_KEY_PATH)
    expect(res.text).toBe(INDEXNOW_KEY)
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(INDEXNOW_KEY).toMatch(/^[0-9a-f]{8,128}$/)
  })
})

describe('tell-search-engines.yml', () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const yml = readFileSync(path.join(here, '../../.github/workflows/tell-search-engines.yml'), 'utf-8')

  it('runs apart from the deals job, on a named Ubuntu, and its commit starts no publish', () => {
    expect(yml).toContain('group: tell-search-engines')
    expect(yml).toMatch(/runs-on: ubuntu-\d+\.\d+/)
    expect(yml).toContain('[skip ci] [skip render]')
    expect(yml).not.toContain('secrets.')
    // package-lock.json looks changed on GitHub's machines, and a rebase refuses to start then
    expect(yml).not.toMatch(/git (pull|rebase)/)
  })
})
