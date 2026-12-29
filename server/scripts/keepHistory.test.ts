import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureLookBack, recordStoreReadings } from '../utils/lookBack.js'
import { GAS_PAGE, keepDeals, keepGasPrices, keepHistory, keepStateSales, parseCountySales, parseGasPage, STATE_PAGE } from './keepHistoryRun.js'

// ADR-148. Nothing here goes to the network: every page is made up.
let dir: string
let db: DatabaseSync
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'keep-'))
  db = new DatabaseSync(path.join(dir, 'products.db'))
  ensureLookBack(db)
})
afterEach(() => {
  if (db.isOpen) db.close()
  rmSync(dir, { recursive: true, force: true })
})
const all = (sql: string) => (db.prepare(sql).all() as object[]).map((r) => ({ ...r }))

describe('deals', () => {
  const deal = (description: string) => ({ type: 'daily', description, discountPct: 20, startTime: null, endTime: null, daysValid: ['monday'] })
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { env: { ...process.env, GIT_COMMITTER_DATE: when } })
  let when: string
  const save = (at: string, stores: Record<string, [string, string[], boolean?]>, subject = 'chore(data): refresh seed [skip ci]') => {
    when = at
    mkdirSync(path.join(dir, 'server/data'), { recursive: true })
    writeFileSync(path.join(dir, 'server/data/data.json'), JSON.stringify({
      note: `ø ${at}`, // more bytes than letters, so that sizes are counted in bytes
      dispensaries: Object.entries(stores).map(([id, [lastFetchedAt, deals, stale = false]]) => ({ id, lastFetchedAt, stale, deals: deals.map(deal) })),
    }))
    git('add', '-A')
    git('commit', '-q', '-m', subject)
  }
  const rows = () => all("SELECT dispensaryId AS s, readAt, json_extract(deals_json, '$[0].description') AS d, deals_json IS NULL AS lost FROM deal_reading ORDER BY readAt, s")

  it('keeps each reading once, by the time the store was really read', () => {
    when = '2027-01-01T00:00:00Z'
    git('init', '-q', '-b', 'master')
    save('2026-06-09T22:00:00Z', { a: ['2026-06-09T00:00:00.000Z', []] }, 'Seed') // made up, never read
    save('2027-01-01T10:01:00Z', { a: ['2027-01-01T10:00:00.000Z', ['20% off']], b: ['2027-01-01T10:00:00.000Z', ['BOGO']] })
    // b gives nothing back: its old list is only carried along
    save('2027-01-01T14:01:00Z', { a: ['2027-01-01T14:00:00.000Z', ['20% off']], b: ['2027-01-01T10:00:00.000Z', ['BOGO'], true] })
    // a person's edit is not a reading
    save('2027-01-01T15:00:00Z', { a: ['2027-01-01T14:00:00.000Z', ['20% off']], b: ['2027-01-01T10:00:00.000Z', ['BOGO'], true] , c: ['', []] }, 'Add a store')
    const expected = [
      { s: 'a', readAt: '2027-01-01T10:00:00.000Z', d: '20% off', lost: 0 },
      { s: 'b', readAt: '2027-01-01T10:00:00.000Z', d: 'BOGO', lost: 0 },
      { s: 'a', readAt: '2027-01-01T14:00:00.000Z', d: '20% off', lost: 0 },
      { s: 'b', readAt: '2027-01-01T14:01:00.000Z', d: null, lost: 1 },
    ]
    expect(keepDeals(db, dir, 'master')).toBe('deals: 4 new versions, 4 readings added')
    expect(rows()).toEqual(expected)
    expect(keepDeals(db, dir, 'master')).toBe('deals: 0 new versions, 0 readings added')

    // the menu answered and had no deals: a reading like any other
    save('2027-01-02T10:01:00Z', { a: ['2027-01-02T10:00:00.000Z', []] })
    expect(keepDeals(db, dir, 'master')).toBe('deals: 1 new versions, 1 readings added')
    expect(all("SELECT deals_json FROM deal_reading WHERE readAt LIKE '2027-01-02%'")).toEqual([{ deals_json: '[]' }])
  })
})

describe('gas price', () => {
  // Built like EIA's page of December 22, 2026
  const page = (december: string) => {
    const old = Array.from({ length: 21 * 12 }, (_, i) => `<tr><td class='B6'>&nbsp;&nbsp;${2003 + Math.floor(i / 12)}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i % 12]}</td>` +
      ['04', '11', '18', '25'].map((d) => `<td class='B5'>${String((i % 12) + 1).padStart(2, '0')}/${d}&nbsp;</td><td class='B3'>2.500&nbsp;</td>`).join('') + '</tr>')
    return Buffer.from(`<table><tr><th>Year-Month</th><th>Week 1</th></tr>${old.join('')}<tr><td>&nbsp;&nbsp;2026-Dec</td>${december}<td class='B5'>&nbsp;</td><td class='B3'>&nbsp;</td></tr></table>`)
  }
  const dec = "<td class='B5'>12/14&nbsp;</td><td class='B3'>4.136&nbsp;</td><td class='B5'>12/21&nbsp;</td><td class='B3'>4.060&nbsp;</td>"
  const now = new Date('2026-12-29T19:00:00Z')

  it('takes every week with its own date, and asks again only when a new one can be there', async () => {
    let asked = 0
    const fetch = async (url: string) => { asked++; expect(url).toBe(GAS_PAGE); return page(dec) }
    expect(await keepGasPrices(db, now, fetch)).toContain('newest is the week of 2026-12-21')
    expect(all('SELECT weekOf, price FROM gas_price_week ORDER BY weekOf DESC LIMIT 2')).toEqual([{ weekOf: '2026-12-21', price: 4.06 }, { weekOf: '2026-12-14', price: 4.136 }])
    await keepGasPrices(db, new Date('2026-12-28T19:00:00Z'), fetch)
    expect(asked).toBe(1)
    // a corrected week replaces the old figure
    await keepGasPrices(db, now, async () => page(dec.replace('4.136', '4.140')))
    expect(all("SELECT price FROM gas_price_week WHERE weekOf = '2026-12-14'")).toEqual([{ price: 4.14 }])
  })

  it('bears a day without an answer, but not weeks of it, nor a page it does not understand', async () => {
    const down = async () => { throw new Error('timeout') }
    await expect(keepGasPrices(db, now, down)).rejects.toThrow('timeout')
    await keepGasPrices(db, now, async () => page(dec))
    expect(await keepGasPrices(db, new Date('2027-01-05T19:00:00Z'), down)).toContain('no answer today')
    await expect(keepGasPrices(db, new Date('2027-01-20T19:00:00Z'), down)).rejects.toThrow('timeout')
    await expect(keepGasPrices(db, new Date('2027-01-20T19:00:00Z'), async () => page(dec))).rejects.toThrow('the newest gas price is for the week of 2026-12-21')
    await expect(keepGasPrices(db, now, async () => Buffer.from('<p>moved</p>'))).rejects.toThrow('only 0 weeks')
    expect(() => parseGasPage("<table><tr><td>2026-Dec</td><td>11/30</td><td>4.1</td></tr></table>")).toThrow('odd week')
  })
})

it('keeps how each store was read, a failed one without a number', () => {
  recordStoreReadings(db, { a: { status: 'whole', products: 2116, missed: 0 }, b: { status: 'failed', products: null, missed: null } }, '2027-01-01T18:00:00.000Z')
  recordStoreReadings(db, { a: { status: 'empty', products: 0, missed: null } }, '2027-01-01T18:00:00.000Z') // the first one stands
  expect(all('SELECT * FROM store_reading')).toEqual([
    { dispensaryId: 'a', readAt: '2027-01-01T18:00:00.000Z', status: 'whole', products: 2116, missed: 0 },
    { dispensaryId: 'b', readAt: '2027-01-01T18:00:00.000Z', status: 'failed', products: null, missed: null },
  ])
})

describe('state sales', () => {
  it('says how an unknown layout looks instead of guessing', () => {
    expect(() => parseCountySales([{ name: 'Sheet1', rows: [['Total', 'x']] }], 'FY2025')).toThrow('laid out differently: [Sheet1] Total | x')
  })

  // The layout of the state's files up to 2017: a sheet for each kind of licence, and each county's name in capitals
  const counties = ('ADAMS ASOTIN BENTON CHELAN CLALLAM CLARK COLUMBIA COWLITZ DOUGLAS FERRY FRANKLIN GRANT ISLAND JEFFERSON KING KITSAP KITTITAS KLICKITAT ' +
    'LEWIS LINCOLN MASON OKANOGAN PACIFIC PIERCE SKAGIT SKAMANIA SNOHOMISH SPOKANE STEVENS THURSTON').split(' ').concat('SAN JUAN')
  const sheet = (name: string, each: number, total = each * counties.length) => ({
    name,
    rows: [
      ['Privilege:', name, '', ''],
      ['County', 'Reporting Period', 'Total Sales', 'Excise Tax'],
      ...counties.map((c) => [c, '07/01/2015 - 06/30/2016', String(each), '0']),
      ['', 'Total', String(total), '0'],
    ],
  })

  it('keeps apart what growers, makers and stores sold', () => {
    const rows = parseCountySales([sheet('All', 30), sheet('Producer', 10), sheet('Retailer', 20)], 'Fiscal Year 2016 Sales and Excise Tax by County')
    expect(rows).toHaveLength(31 * 3 * 2)
    expect(rows.filter((r) => r.county === 'San Juan' && r.figure === 'Total Sales')).toEqual([
      { fiscalYear: 2016, county: 'San Juan', licence: 'All', figure: 'Total Sales', amount: 30 },
      { fiscalYear: 2016, county: 'San Juan', licence: 'Producer', figure: 'Total Sales', amount: 10 },
      { fiscalYear: 2016, county: 'San Juan', licence: 'Retailer', figure: 'Total Sales', amount: 20 },
    ])
  })

  it("stops when the counties don't add up to the state's own total, or a figure is there twice", () => {
    expect(() => parseCountySales([sheet('Retailer', 20, 700)], 'Fiscal Year 2016')).toThrow('[Retailer] gives 700 as total for Total Sales, but its counties add up to 620')
    expect(() => parseCountySales([sheet('Retailer', 20), sheet('Retailer', 20)], 'Fiscal Year 2016')).toThrow('two figures for 2016|Adams|Retailer|Total Sales')
  })

  it('stops when the page no longer lists the files, and looks once a month', async () => {
    await expect(keepStateSales(db, new Date('2027-01-01'), async (url) => { expect(url).toBe(STATE_PAGE); return Buffer.from('<a href="/x.pdf">Sales</a>') })).rejects.toThrow('lists no sales by county')
  })
})

it('one part that fails does not stop the others', async () => {
  db.close()
  const r = await keepHistory(path.join(dir, 'products.db'), dir, new Date('2027-01-01'), async () => { throw new Error('no internet') })
  expect(r.lines).toEqual([])
  expect(r.failed.map((f) => f.split(' not saved')[0])).toEqual(['deals', 'gas price', 'state sales'])
})
