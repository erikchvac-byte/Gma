import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import axios from 'axios'
import * as cheerio from 'cheerio'
import { ensureLookBack, inTransaction, note, recordDeals, recordGasPrices, setNote, type DealsVersion } from '../utils/lookBack.js'
import { readXlsx, type Sheet } from '../utils/xlsx.js'

// ADR-148: once a day, on Q, just before the price history is copied to Google Drive (copy-prices-local.ps1),
// adds to products.db what is worth having when looking back: every store's deals, the gas price by week and
// the state's sales by county. It visits no store. Each part stands alone: one that fails is reported and
// the others go on. No AI.
//
//   npx tsx scripts/keepHistoryRun.ts --db <products.db> --repo <folder with the project's git history>

const DATA_FILE = 'server/data/data.json'
const ROBOT_COMMIT = 'chore(data): refresh seed' // what scrape-ingest.yml calls the versions it saves

function git(repo: string, args: string[], input?: string): Buffer {
  const r = spawnSync('git', ['--no-optional-locks', '-C', repo, ...args], { input, maxBuffer: 1024 ** 3, windowsHide: true })
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.error?.message ?? r.stderr.toString().trim()}`)
  return r.stdout
}

// The deals job on GitHub saves data.json after every run that changed it, so its versions are the record of
// what was read and when. Goes on from the last version it has seen; the first time it reads all of them.
export function keepDeals(db: DatabaseSync, repo: string, branch = 'origin/master'): string {
  const last = note(db, 'deals:lastCommit')
  const known = last !== null && spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', last, branch], { windowsHide: true }).status === 0
  const log = git(repo, ['log', '--reverse', '--format=%H %cI %s', known ? `${last}..${branch}` : branch, '--', DATA_FILE]).toString('utf-8')
  const versions = log.split('\n').filter(Boolean).map((line) => {
    const [hash, at, ...subject] = line.split(' ')
    return { hash, savedAt: subject.join(' ').startsWith(ROBOT_COMMIT) ? new Date(at).toISOString() : null }
  })
  let added = 0
  // A hundred at a time: one file is about 100 KB, and there are well over a thousand
  for (let i = 0; i < versions.length; i += 100) {
    const some = versions.slice(i, i + 100)
    const out = git(repo, ['cat-file', '--batch'], some.map((v) => `${v.hash}:${DATA_FILE}\n`).join(''))
    let at = 0
    inTransaction(db, () => {
      for (const v of some) {
        const lineEnd = out.indexOf(10, at)
        const size = Number(out.toString('utf-8', at, lineEnd).split(' ')[2])
        if (!Number.isFinite(size)) throw new Error(`version ${v.hash} of ${DATA_FILE} can't be read`)
        const file = JSON.parse(out.toString('utf-8', lineEnd + 1, lineEnd + 1 + size)) as DealsVersion
        added += recordDeals(db, { savedAt: v.savedAt, dispensaries: file.dispensaries })
        at = lineEnd + 1 + size + 1
      }
      setNote(db, 'deals:lastCommit', some[some.length - 1].hash)
    })
  }
  return `deals: ${versions.length} new versions, ${added} readings added`
}

export const GAS_PAGE = 'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=EMM_EPMR_PTE_SWA_DPG&f=W'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY = 24 * 3600 * 1000

// EIA's page of the whole series, back to 2003. It needs no key; the site's own key stands only at Render.
export function parseGasPage(html: string): { weekOf: string; price: number }[] {
  const $ = cheerio.load(html)
  const weeks: { weekOf: string; price: number }[] = []
  for (const tr of $('tr').toArray()) {
    const cells = $(tr).children('td').toArray().map((td) => $(td).text().replace(/\s+/g, ' ').trim())
    const month = /^(\d{4})-\s?([A-Z][a-z]{2})$/.exec(cells[0] ?? '')
    if (!month) continue
    for (let i = 1; i + 1 < cells.length; i += 2) {
      const day = /^(\d{2})\/(\d{2})$/.exec(cells[i])
      const price = Number(cells[i + 1])
      if (!day || cells[i + 1] === '') continue
      if (Number(day[1]) !== MONTHS.indexOf(month[2]) + 1 || !(price > 0.5 && price < 20)) throw new Error(`the gas price page has an odd week: ${cells.join(' | ')}`)
      weeks.push({ weekOf: `${month[1]}-${day[1]}-${day[2]}`, price })
    }
  }
  return weeks
}

type Get = (url: string) => Promise<Buffer>
const get: Get = async (url) => (await axios.get<ArrayBuffer>(url, { responseType: 'arraybuffer', timeout: 60_000 })).data as unknown as Buffer

export async function keepGasPrices(db: DatabaseSync, now: Date, fetch: Get = get): Promise<string> {
  const newest = () => (db.prepare('SELECT MAX(weekOf) AS w FROM gas_price_week').get() as { w: string | null }).w
  const age = (w: string | null) => (w ? (now.getTime() - Date.parse(w)) / DAY : Infinity)
  // A Monday's price is out on that Monday or the day after, so there is nothing to ask for before that
  if (age(newest()) < 8) return `gas price: have the week of ${newest()}`
  let page: Buffer
  try {
    page = Buffer.from(await fetch(GAS_PAGE))
  } catch (err) {
    // The page always holds every week, so a day without an answer loses nothing
    if (age(newest()) <= 21) return `gas price: no answer today, have the week of ${newest()}`
    throw err
  }
  const weeks = parseGasPage(page.toString('utf-8'))
  if (weeks.length < 1000) throw new Error(`the gas price page gave only ${weeks.length} weeks`)
  const added = recordGasPrices(db, weeks, now.toISOString())
  if (age(newest()) > 21) throw new Error(`the newest gas price is for the week of ${newest()}`)
  return `gas price: ${added} weeks added or corrected, newest is the week of ${newest()}`
}

export const STATE_PAGE = 'https://lcb.wa.gov/records/frequently-requested-lists'

const COUNTIES = new Set(
  ('Adams Asotin Benton Chelan Clallam Clark Columbia Cowlitz Douglas Ferry Franklin Garfield Grant Grays_Harbor Island Jefferson King Kitsap Kittitas ' +
    'Klickitat Lewis Lincoln Mason Okanogan Pacific Pend_Oreille Pierce San_Juan Skagit Skamania Snohomish Spokane Stevens Thurston Wahkiakum Walla_Walla ' +
    'Whatcom Whitman Yakima').split(' ').map((c) => c.replace('_', ' ')),
)

export interface CountyFigure { fiscalYear: number; county: string; licence: string; figure: string; amount: number }

const yearIn = (text: string): number | null => {
  const m = /(?:FY|fiscal year)\s*'?(\d{4}|\d{2})\b/i.exec(text)
  return m ? (m[1].length === 2 ? 2000 : 0) + Number(m[1]) : null
}

export function parseCountySales(sheets: Sheet[], linkText: string): CountyFigure[] {
  const out: CountyFigure[] = []
  const seen = new Set<string>()
  for (const sheet of sheets) {
    const top = sheet.rows.findIndex((r) => r.some((c) => /^county/i.test(c)))
    if (top < 0) continue
    const head = sheet.rows[top]
    const countyAt = head.findIndex((c) => /^county/i.test(c))
    const yearAt = head.findIndex((c) => /year/i.test(c))
    // Above the table: "Privilege: | Retailer". Up to 2017 one file has a sheet for each kind of licence.
    const licence = sheet.rows.slice(0, top).flat().filter(Boolean).join(' ').replace(/^priv\w*:?\s*/i, '') || 'not said'
    const sums = new Map<number, number>()
    for (const row of sheet.rows.slice(top + 1)) {
      const county = (row[countyAt] ?? '').replace(/ county$/i, '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
      if (!COUNTIES.has(county)) continue
      head.forEach((figure, i) => {
        const amount = Number((row[i] ?? '').replace(/[$,]/g, ''))
        if (i === countyAt || i === yearAt || !figure || !row[i] || !Number.isFinite(amount)) return
        const fiscalYear = (yearAt >= 0 ? yearIn(`FY ${(row[yearAt] ?? '').replace(/\D/g, '')}`) : null) ?? yearIn(figure) ?? yearIn(sheet.name) ?? yearIn(linkText)
        if (!fiscalYear) return
        const key = [fiscalYear, county, licence, figure].join('|')
        if (seen.has(key)) throw new Error(`the state sales file has two figures for ${key}`)
        seen.add(key)
        sums.set(i, (sums.get(i) ?? 0) + amount)
        out.push({ fiscalYear, county, licence, figure, amount })
      })
    }
    // The state's own total has to be the sum of what was read
    const total = sheet.rows.slice(top + 1).find((r) => r.some((c) => /^(grand )?total$/i.test(c)))
    for (const [i, sum] of sums) {
      const stated = Number((total?.[i] || 'none').replace(/[$,]/g, ''))
      if (Number.isFinite(stated) && Math.abs(stated - sum) > 1) {
        throw new Error(`the state sales file [${sheet.name}] gives ${stated} as total for ${head[i]}, but its counties add up to ${sum}`)
      }
    }
  }
  // Most of the 39 counties have stores. Fewer means the file is laid out in a way this doesn't know.
  if (new Set(out.map((f) => f.county)).size < 30) {
    const layout = sheets.map((s) => `[${s.name}] ${s.rows.slice(0, 8).map((r) => r.join(' | ')).join(' // ')}`).join(' ')
    throw new Error(`a new state sales file is laid out differently: ${layout.slice(0, 1500)}`)
  }
  return out
}

// Looks once a month whether the state's page links a sales file not kept yet. The state posts about one a year.
export async function keepStateSales(db: DatabaseSync, now: Date, fetch: Get = get): Promise<string> {
  const kept = new Set((db.prepare('SELECT DISTINCT url FROM county_sales').all() as { url: string }[]).map((r) => r.url))
  const looked = note(db, 'stateSales:lookedAt')
  if (looked && kept.size > 0 && now.getTime() - Date.parse(looked) < 30 * DAY) return `state sales: looked on ${looked.slice(0, 10)}`
  // Before anything can go wrong: files this rare need no second try, and no warning, every day
  setNote(db, 'stateSales:lookedAt', now.toISOString())
  const $ = cheerio.load(Buffer.from(await fetch(STATE_PAGE)).toString('utf-8'))
  const links = $('a').toArray()
    .map((a) => ({ text: $(a).text().replace(/\s+/g, ' ').trim(), url: new URL($(a).attr('href') ?? '', STATE_PAGE).href }))
    .filter((l) => /\.xlsx?$/i.test(l.url) && /sales/i.test(l.text) && /by county/i.test(l.text))
  if (links.length === 0) throw new Error("the state's page lists no sales by county any more")
  const problems: string[] = []
  let figures = 0
  for (const link of links.filter((l) => !kept.has(l.url))) {
    const bytes = await fetch(link.url)
    inTransaction(db, () => db.prepare('INSERT OR REPLACE INTO state_file VALUES(?, ?, ?)').run(link.url, now.toISOString(), bytes))
    try {
      const rows = parseCountySales(readXlsx(Buffer.from(bytes)), link.text)
      inTransaction(db, () => {
        const add = db.prepare('INSERT OR REPLACE INTO county_sales VALUES(?, ?, ?, ?, ?, ?)')
        for (const r of rows) add.run(r.fiscalYear, r.county, r.licence, r.figure, r.amount, link.url)
      })
      figures += rows.length
    } catch (err) {
      problems.push(`${link.text}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (problems.length) throw new Error(problems.join(' ## '))
  return `state sales: ${links.length} files on the state's page, ${figures} new figures`
}

export async function keepHistory(dbPath: string, repo: string, now = new Date(), fetch: Get = get): Promise<{ lines: string[]; failed: string[] }> {
  const db = new DatabaseSync(dbPath)
  const lines: string[] = []
  const failed: string[] = []
  try {
    db.exec('PRAGMA busy_timeout = 60000')
    ensureLookBack(db)
    const parts: [string, () => string | Promise<string>][] = [
      ['deals', () => keepDeals(db, repo)],
      ['gas price', () => keepGasPrices(db, now, fetch)],
      ['state sales', () => keepStateSales(db, now, fetch)],
    ]
    for (const [name, part] of parts) {
      try {
        lines.push(await part())
      } catch (err) {
        failed.push(`${name} not saved: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  } finally {
    db.close()
  }
  return { lines, failed }
}

async function main(argv: string[]): Promise<void> {
  const arg = (name: string, or?: string) => {
    const v = argv.includes(name) ? argv[argv.indexOf(name) + 1] : or
    if (!v) throw new Error(`${name} is missing`)
    return v
  }
  const { lines, failed } = await keepHistory(arg('--db'), path.resolve(arg('--repo', '..')))
  for (const l of lines) console.log(l)
  for (const f of failed) console.log(`ERROR: ${f}`)
  if (failed.length) process.exitCode = 1
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  })
}
