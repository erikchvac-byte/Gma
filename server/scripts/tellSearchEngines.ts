import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { INDEXNOW_KEY, INDEXNOW_KEY_PATH } from '../utils/indexNow.js'
import { takenDownStoreIds } from '../utils/takenDownStores.js'

// ADR-146: once a day, look at every page of the live site and tell Bing (IndexNow) which ones changed
// for a reader. Runs in .github/workflows/tell-search-engines.yml, never in the web server: Render
// restarts on every publish and forgets everything, so it can't know what was already told.
//
// The rules it follows (indexnow.org/documentation and /faq, read 2026-12-28):
// - only addresses that were added, changed or removed, never the whole site as a routine;
// - not the same address many times a day: here at most once per calendar day;
// - pages that are gone or lead elsewhere are told too, once;
// - 200 and 202 mean "received", not "will be shown".

const SITE = 'https://gmaslist.com'
// Bing's own address for it (www.bing.com/indexnow/meta.json), so the answer is Bing's own
const ENDPOINT = 'https://www.bing.com/indexnow'
const RUNS_KEPT = 30
const DAY_MS = 24 * 60 * 60 * 1000
// How long Bing may be busy or out of reach before that counts as a problem to repair
const QUIET_FAILURE_DAYS = 7

export interface TellState {
  // the Pacific day of the last look that ended well, so a second try on that day does nothing
  lookedOn: string | null
  lastAccepted: string | null
  // in words, for the warning window on Q (scripts/task-alert.ps1). null = nothing to repair
  problem: string | null
  runs: { at: string; answer: string; told: string[] }[]
  // what each page held when it was last told, and on which day
  pages: Record<string, { version: string; toldOn: string }>
}

export const EMPTY_STATE: TellState = { lookedOn: null, lastAccepted: null, problem: null, runs: [], pages: {} }

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December'

// The lines a reader sees, without what changes by itself: dates, totals ("610 same-product
// comparisons across 12 stores") and the gas price, which moves a few cents every week. What is left
// differs only when a price, a product, a deal, a store, its details or the page's own words differ.
export function readerLines(html: string): string[] {
  const title = /<title>[\s\S]*?<\/title>/i.exec(html)?.[0] ?? ''
  const body = html
    .replace(/<head>[\s\S]*?<\/head>/i, '')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
  const lines = `${title}\n${body}`
    .replace(/<\/?(?:title|p|div|li|ul|ol|dl|dt|dd|tr|td|th|table|h\d|section|article|header|footer|main|nav|br|summary|details)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((line) =>
      line
        .replace(new RegExp(`(?:${MONTHS}) \\d{1,2}(?:, \\d{4})?`, 'g'), '(date)')
        .replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, '(date)')
        .replace(/\$[\d.]+(?= more in gas| a gallon)/g, '$#')
        .replace(/\b[\d,]+(?= of (?:these|its|\d))/g, '#')
        .replace(/\b[\d,]+ ((?:[\w-]+ ){0,2}(?:product|comparison|store|deal|listing|non-comparable|flagged))s?\b/g, '# $1')
        .replace(/(lowest-priced of|Showing \S+ of) [\d,]+/g, '$1 #')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line !== '')
  // sorted and without doubles: the same facts in another order are no news
  return [...new Set(lines)].sort()
}

export const pageVersion = (html: string): string =>
  createHash('sha256').update(readerLines(html).join('\n')).digest('hex').slice(0, 16)

export function sitemapPaths(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => m[1])
    .filter((url) => url === SITE || url.startsWith(`${SITE}/`))
    .map((url) => url.slice(SITE.length) || '/')
}

export const pacificDay = (at: Date): string => at.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })

export interface Tools {
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  now: () => Date
  wait: (ms: number) => Promise<void>
}

// null = the page can't be read now (the server is restarting, say); it is left for the next day
async function currentVersion(path: string, tools: Tools): Promise<string | null> {
  try {
    const res = await tools.fetch(SITE + path, {
      redirect: 'manual',
      // no "bot" in the name: the server's crawler log is for search engines
      headers: { 'User-Agent': 'gmaslist-page-check' },
      signal: AbortSignal.timeout(60_000),
    })
    if (res.status === 200) return pageVersion(await res.text())
    if (res.status === 404 || res.status === 410) return 'gone'
    if (res.status >= 300 && res.status < 400) return `leads to ${res.headers.get('location') ?? '?'}`
    return null
  } catch {
    return null
  }
}

// The key file proves the message is ours, and it is only there once the publish that brought it is live.
async function keyFileIsLive(tools: Tools): Promise<boolean> {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const res = await tools.fetch(SITE + INDEXNOW_KEY_PATH, { signal: AbortSignal.timeout(60_000) })
      if (res.status === 200 && (await res.text()).trim() === INDEXNOW_KEY) return true
    } catch {
      // the server is starting; tried again below
    }
    if (attempt < 30) await tools.wait(30_000)
  }
  return false
}

// What Bing's answer means and whether something has to be repaired (indexnow.org/documentation).
export function readAnswer(status: number): { accepted: boolean; repair: string | null } {
  if (status === 200 || status === 202) return { accepted: true, repair: null }
  if (status === 400) return { accepted: false, repair: 'Bing could not read the message (400).' }
  if (status === 403) return { accepted: false, repair: "Bing could not confirm the site's key file (403)." }
  if (status === 422) return { accepted: false, repair: "Bing says the addresses or the key don't fit this site (422)." }
  return { accepted: false, repair: null } // 429 too often, 5xx: tried again later
}

// One look at the site. Returns the new state; the caller writes it down. Never throws for a site or a
// search engine that doesn't answer.
export async function tell(before: TellState, tools: Tools): Promise<TellState> {
  const now = tools.now()
  const today = pacificDay(now)

  const after = (answer: string, told: string[], change: Partial<TellState>): TellState => ({
    ...before,
    ...change,
    runs: [{ at: now.toISOString(), answer, told }, ...before.runs].slice(0, RUNS_KEPT),
  })
  // Not getting through is normal now and then, so it is only a problem after a week without success
  const notNow = (answer: string): TellState => {
    const lastGood = before.lastAccepted ?? before.runs.at(-1)?.at ?? now.toISOString()
    const tooLong = now.getTime() - Date.parse(lastGood) > QUIET_FAILURE_DAYS * DAY_MS
    const problem = tooLong ? `Nothing got through for more than a week. Last answer: ${answer}.` : before.problem
    return after(answer, [], { problem })
  }

  if (!(await keyFileIsLive(tools))) return notNow('the key file is not on the site')

  let listed: string[] = []
  try {
    const res = await tools.fetch(`${SITE}/sitemap.xml`, { signal: AbortSignal.timeout(60_000) })
    if (res.status === 200) listed = sitemapPaths(await res.text())
  } catch {
    // listed stays empty
  }
  if (listed.length === 0) return notNow("the site's page list could not be read")

  const known = Object.keys(before.pages)
  const takenDown = takenDownStoreIds().map((id) => `/store/${id}`)
  const changed: { path: string; version: string }[] = []
  let vanished = 0
  for (const path of new Set([...listed, ...known, ...takenDown])) {
    const version = await currentVersion(path, tools)
    if (version === null) continue
    const isPage = version !== 'gone' && !version.startsWith('leads to ')
    // a page that answers but is no longer in the list isn't offered to search engines
    if (isPage && !listed.includes(path)) continue
    const last = before.pages[path]
    if (!isPage && last !== undefined && last.version !== version) vanished++
    if (last?.version === version || last?.toldOn === today) continue
    changed.push({ path, version })
  }
  // Half the site gone at once is a fault of the site, not news for search engines.
  if (vanished > 3 && vanished > known.length / 2) {
    return after('not sent', [], { problem: `${vanished} pages of the site no longer open, so nothing was sent.` })
  }
  if (changed.length === 0) return after('nothing changed', [], { lookedOn: today, problem: null })

  let status: number
  try {
    const res = await tools.fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: new URL(SITE).host,
        key: INDEXNOW_KEY,
        keyLocation: SITE + INDEXNOW_KEY_PATH,
        urlList: changed.map((c) => SITE + c.path),
      }),
      signal: AbortSignal.timeout(60_000),
    })
    status = res.status
  } catch {
    return notNow('Bing did not answer')
  }
  const { accepted, repair } = readAnswer(status)
  if (repair !== null) return after(String(status), [], { problem: repair })
  if (!accepted) return notNow(String(status))

  const pages = { ...before.pages }
  for (const { path, version } of changed) pages[path] = { version, toldOn: today }
  return after(String(status), changed.map((c) => c.path), {
    lookedOn: today,
    lastAccepted: now.toISOString(),
    problem: null,
    pages,
  })
}

// CLI only when executed directly (not when imported by tests):
//   tellSearchEngines.ts <state file> [--again]
// --again also looks when today's look is already done; an address is still told once a day at most.
const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const [file, again] = process.argv.slice(2)
  if (!file) {
    console.error('usage: tellSearchEngines.ts <state file> [--again]')
    process.exit(1)
  }
  // A file that is there but can't be read stops the run: starting afresh would tell every page again.
  const before: TellState = existsSync(file) ? { ...EMPTY_STATE, ...JSON.parse(readFileSync(file, 'utf-8')) } : EMPTY_STATE
  if (before.lookedOn === pacificDay(new Date()) && again !== '--again') {
    console.log('Already done today.')
  } else {
    const state = await tell(before, {
      fetch: (url, init) => fetch(url, init),
      now: () => new Date(),
      wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    })
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`)
    const run = state.runs[0]
    // ::notice:: shows on the run's page, also for who isn't signed in to GitHub
    console.log(`::notice::Answer: ${run.answer}. Addresses told: ${run.told.length}`)
    for (const path of run.told) console.log(`  ${path}`)
    if (state.problem !== null) console.log(`::error::${state.problem}`)
  }
}
