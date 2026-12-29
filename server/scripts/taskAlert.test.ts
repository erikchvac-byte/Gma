import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// ADR-122. Runs the real scripts/task-alert.ps1 over made-up task results. The nightly tasks use
// Windows PowerShell 5.1, so that is what runs on Windows; elsewhere PowerShell 7 if there is one
// (GitHub's Ubuntu machines have it), else these tests are skipped.
const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scripts')
const ALERT = path.join(SCRIPTS, 'task-alert.ps1')
const isWindows = process.platform === 'win32'
const shell = isWindows ? 'powershell.exe' : 'pwsh'
const hasShell = spawnSync(shell, ['-NoProfile', '-Command', 'exit 0']).status === 0

interface Task { name: string; lastRun: string; result: number; weekly?: boolean; disabled?: boolean }
interface Listing { title: string; text: string; keys: string[]; quiet: string[] }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'task-alert-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

// Logs are written while the test runs, so their file time is always after these past runs.
const DUTCHIE_LOG = 'Dev/Happy-dutchie-ingest/.dutchie-ingest/ingest-20261227.log'
const WEEDMAPS_LOG = 'Dev/Happy-weedmaps-ingest/.weedmaps-ingest/ingest-20261227.log'

function log(file: string, lines: string[]) {
  const full = path.join(dir, file)
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, lines.map((l) => `2026-01-02 02:00:02  ${l}`).join('\r\n'))
}
// A date before the test machine's clock, so the log counts as written during the run.
const now = '2026-01-02T07:00:00'
const at = (time: string) => `2026-01-02T${time}`

function fixture(tasks: Task[], versionCheck: unknown = null, searchEngines: unknown = null): string {
  const file = path.join(dir, 'fixture.json')
  writeFileSync(file, JSON.stringify({ home: dir, now, tasks, versionCheck, searchEngines }))
  return file
}

function run(args: string[]) {
  return spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ALERT, '-StateDir', path.join(dir, 'state'), ...args], {
    encoding: 'utf-8',
  })
}
function list(tasks: Task[], versionCheck: unknown = null, searchEngines: unknown = null): Listing {
  const res = run(['-List', '-FixturePath', fixture(tasks, versionCheck, searchEngines)])
  expect(res.stderr).toBe('')
  return JSON.parse(res.stdout)
}

const dutchieFailed: Task = { name: 'GmaS Dutchie Ingest', lastRun: at('02:00:01'), result: 1 }
const weedmapsFailed: Task = { name: 'GmaS Weedmaps Ingest', lastRun: at('02:30:01'), result: 1 }
const REFUSED = '[weedmaps:kaleafa] https://weedmaps.com/x Error: weedmaps GET https://weedmaps.com/x -> HTTP 406'

const versions = (ranAt: string, checks: { label: string; ok: boolean; live?: boolean; versions?: string }[]) => ({ ranAt, checks })

it('every nightly runner starts the helper before it does anything that can stop it', () => {
  const runners = readdirSync(SCRIPTS).filter((f) => f.endsWith('-local.ps1'))
  expect(runners.length).toBe(7)
  for (const file of runners) {
    const text = readFileSync(path.join(SCRIPTS, file), 'utf-8')
    const start = text.indexOf("'task-alert.ps1'), $PID")
    expect(start, file).toBeGreaterThan(0)
    expect(text.search(/^\s*exit \d/m), file).toBeGreaterThan(start)
    expect(text, file).toMatch(/^catch \{[\s\S]*?Write-Log "ERROR: \$\(\$_\.Exception\.Message\)"\r?\n\s+exit 1/m)
  }
})

describe.skipIf(!hasShell)('task-alert.ps1', { timeout: 60_000 }, () => {
  it('says nothing when every task is fine, running, new, switched off or one night late', () => {
    const found = list([
      { name: 'GmaS Dutchie Ingest', lastRun: at('02:00:01'), result: 0 },
      { name: 'GmaS Derive Facts', lastRun: at('03:00:01'), result: 267009 },
      { name: 'GmaS New', lastRun: '1999-11-30T00:00:00', result: 267011 },
      { name: 'GmaS Off', lastRun: '2025-06-01T00:00:00', result: 1, disabled: true },
      { name: 'GmaS Reddit Monitor', lastRun: '2025-12-31T05:00:01', result: 0 },
      { name: 'GmaS AI Citation Monitor', lastRun: '2025-12-29T05:00:00', result: 0, weekly: true },
    ])
    expect(found.keys).toEqual([])
    expect(found.text).toBe('')
  })

  it('names the failed task, when it failed, what it is for and the reason in its log', () => {
    log(DUTCHIE_LOG, [
      '=== dutchie local ingest start (worktree: x) ===',
      'ERROR: an older run in the same file',
      '=== dutchie local ingest start (worktree: x) ===',
      'ERROR: scraper-svc failed to become healthy -- aborting',
      "ModuleNotFoundError: No module named 'playwright'",
      '=== dutchie local ingest end ===',
    ])
    const found = list([dutchieFailed])
    expect(found.title).toBe('gmaslist.com: 1 problem on this PC')
    expect(found.text).toContain('GmaS Dutchie Ingest failed on January 2, 2:00 AM')
    expect(found.text).toContain('Collects store prices.')
    expect(found.text).toContain('Its log says: scraper-svc failed to become healthy -- aborting')
    expect(found.text).not.toContain('older run')
  })

  it('still reports a run that logged nothing, and a task it does not know', () => {
    const found = list([dutchieFailed, { name: 'GmaS Something New', lastRun: at('04:00:00'), result: 3221225786 }])
    expect(found.title).toContain('2 problems')
    expect(found.text).toContain('Its log gives no reason.')
    expect(found.text).toContain('GmaS Something New failed')
  })

  it('names the refusal of a paid service, once each', () => {
    // From the citation monitor's log of December 21, 2026, which the first version read as "no reason".
    const anthropic = `! "Where?" - Anthropic API 401: {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_1"}`
    const perplexity = `! "Where?" - Perplexity API 401: {"error":{"message":"You exceeded your current quota, add credits.","type":"insufficient_quota","code":401}}`
    log('GmaS-data/citation-runs/citation-20260102.log', [
      '=== AI-citation monitor start (server: x; dry=False) ===',
      anthropic, anthropic, 'perplexity: cited in 0/8, 8 error(s)', perplexity, perplexity,
      'run exit code: 0', 'OK', '=== AI-citation monitor end ===',
    ])
    const found = list([{ name: 'GmaS AI Citation Monitor', lastRun: at('05:00:00'), result: 1, weekly: true }])
    expect(found.text).toContain('Its log says: Anthropic API 401: invalid x-api-key / Perplexity API 401: You exceeded your current quota, add credits.')
  })

  it('does not warn about Weedmaps refusing, but mentions it beside another failure', () => {
    log(WEEDMAPS_LOG, ['=== weedmaps residential ingest start (x) ===', REFUSED, '[weedmapsRun] no store returned a single product', 'WARN: scrape reported errors'])
    expect(list([weedmapsFailed]).keys).toEqual([])
    const both = list([weedmapsFailed, dutchieFailed])
    expect(both.keys).toHaveLength(1)
    expect(both.text).toContain('Weedmaps still refuses')
  })

  it('does warn when Weedmaps fails for any other reason', () => {
    log(WEEDMAPS_LOG, ['=== weedmaps residential ingest start (x) ===', REFUSED, '[weedmaps:kaleafa] https://weedmaps.com/y Error: getaddrinfo ENOTFOUND'])
    expect(list([weedmapsFailed]).keys).toHaveLength(1)
    log(WEEDMAPS_LOG, ['=== weedmaps residential ingest start (x) ===', 'ERROR: git fetch failed -- aborting run'])
    expect(list([weedmapsFailed]).text).toContain('git fetch failed')
  })

  it('reports a task that has stopped running', () => {
    const found = list([{ name: 'GmaS Derive Facts', lastRun: '2025-12-30T03:00:01', result: 0 }])
    expect(found.text).toContain('GmaS Derive Facts has stopped running')
    expect(found.text).toContain('Last run: December 30, 3:00 AM')
  })

  it('stays silent about the monthly test unless something the site uses today fails (ADR-149)', () => {
    const now22 = { label: 'The website', ok: true, live: true, versions: 'Node 22' }
    expect(list([], versions('2026-01-01T20:00:00Z', [now22])).keys).toEqual([])
    // the result of December 26, 2026: only a mix the site doesn't use failed
    const newer = { label: 'Newest', ok: false, live: false, versions: 'Node 26' }
    expect(list([], versions('2026-01-01T20:00:00Z', [now22, newer])).keys).toEqual([])
    expect(list([dutchieFailed], versions('2026-01-01T20:00:00Z', [now22, newer])).text).not.toContain('Newest')

    const live = list([], versions('2026-01-01T20:00:00Z', [{ ...now22, ok: false }, newer]))
    expect(live.title).toBe('gmaslist.com: 1 problem on this PC')
    expect(live.text).toContain('found a problem with what the site uses today')
    expect(live.text).toContain('FAILS: The website (Node 22)')
    expect(live.text).not.toContain('Newest')
    expect(live.text).toContain('tell Claude')

    expect(list([], versions('2025-11-01T20:00:00Z', [])).text).toContain('monthly test of newer versions has stopped running')
  })

  it('says when Bing can no longer be told about changed pages, once per problem (ADR-146)', () => {
    const told = (at: string, problem: string | null) => ({ lookedOn: null, lastAccepted: '2025-12-20T20:47:00Z', problem, runs: [{ at, answer: '403', told: [] }], pages: { '/': { version: 'x', toldOn: '2025-12-20' } } })
    expect(list([], null, told('2026-01-01T20:47:00Z', null)).keys).toEqual([])

    const failed = list([], null, told('2026-01-01T20:47:00Z', "Bing could not confirm the site's key file (403)."))
    expect(failed.title).toContain('1 problem')
    expect(failed.text).toContain('Telling Bing about changed pages failed on January 1')
    expect(failed.text).toContain('(403)')
    // the same problem a day later is the same line, so OK keeps it away
    expect(list([], null, told('2026-01-02T12:00:00Z', "Bing could not confirm the site's key file (403).")).keys).toEqual(failed.keys)

    expect(list([], null, told('2025-12-25T20:47:00Z', null)).text).toContain('Telling Bing about changed pages has stopped running')
  })

  it('says when the copy of the price history failed, never finished or stopped (ADR-147)', () => {
    const state = (startedAt: string, endedAt: string | null, problem: string | null) => {
      mkdirSync(path.join(dir, 'GmaS-data/price-copy'), { recursive: true })
      writeFileSync(path.join(dir, 'GmaS-data/price-copy/state.json'), JSON.stringify({ startedAt, endedAt, problem }))
    }
    state(at('03:00:00'), at('03:02:00'), null)
    expect(list([]).keys).toEqual([])
    state(at('03:00:00'), null, null) // four hours is not over yet
    expect(list([]).keys).toEqual([])

    state(at('03:00:00'), at('03:02:00'), 'Google Drive is not there')
    const failed = list([])
    expect(failed.title).toContain('1 problem')
    expect(failed.text).toContain('Saving the price history failed on January 2, 3:00 AM')
    expect(failed.text).toContain('Its log says: Google Drive is not there')
    expect(list([{ name: 'GmaS Derive Facts', lastRun: at('03:00:00'), result: 1, disabled: true }]).keys).toEqual([])

    state(at('02:00:00'), null, null)
    expect(list([]).text).toContain('It started but never finished.')
    state('2025-12-30T03:00:00', '2025-12-30T03:02:00', null)
    expect(list([]).text).toContain('Saving the price history has stopped running')
  })

  it('does not show a run again once the window was closed, but shows the next one', () => {
    const [key] = list([dutchieFailed]).keys
    mkdirSync(path.join(dir, 'state'), { recursive: true })
    writeFileSync(path.join(dir, 'state/seen.txt'), `${key}\r\n`)
    expect(list([dutchieFailed]).keys).toEqual([])
    expect(list([{ ...dutchieFailed, lastRun: at('06:00:00') }]).keys).toHaveLength(1)
  })

  // The window itself, started hidden the way the runners start it. It is fully transparent and
  // closes itself, so nothing shows on the screen.
  it.runIf(isWindows).each([['OK', ''], ['the X', ' -TestCloseByX']])('opens a visible window with the text, and %s marks it as seen', (_how, extra) => {
    const file = fixture([dutchieFailed])
    const state = path.join(dir, 'state')
    const args = `-NoProfile -ExecutionPolicy Bypass -File "${ALERT}" -StateDir "${state}" -FixturePath "${file}" -TestCloseMs 1500${extra}`
    const res = spawnSync(shell, ['-NoProfile', '-Command', `Start-Process powershell.exe -WindowStyle Hidden -Wait -ArgumentList '${args}'`], { encoding: 'utf-8' })
    expect(res.stderr).toBe('')
    expect(existsSync(path.join(state, 'shown.json'))).toBe(true)
    const shown = JSON.parse(readFileSync(path.join(state, 'shown.json'), 'utf-8').replace(/^\uFEFF/, ''))
    expect(shown.visible).toBe(true)
    expect(shown.text).toContain('GmaS Dutchie Ingest failed on January 2')
    expect(list([dutchieFailed]).keys).toEqual([])
  })
})
