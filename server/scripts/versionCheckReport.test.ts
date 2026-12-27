import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildReport, CHECKS } from './versionCheckReport.js'

const WORKFLOWS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../.github/workflows')
const yml = readFileSync(path.join(WORKFLOWS, 'version-check.yml'), 'utf-8')

describe('version-check report', () => {
  it('passes on good results and fails missing, unreadable and failed ones', () => {
    const files: Record<string, string> = {
      'scraper-now': '{"ok":true,"versions":"Playwright 1.60.0, Ubuntu 24.04"}',
      'scraper-new-ubuntu': '{"ok":false,"versions":"Playwright 1.60.0, Ubuntu 26.04"}',
      'scraper-new-packages': 'not json',
      'site-now': '{"ok":"true"}',
    }
    const report = buildReport((id) => files[id] ?? null, '2027-01-01T15:30:00.000Z', 'https://example.test/run')
    expect(report.checks).toHaveLength(CHECKS.length)
    expect(report.checks.filter((c) => c.ok).map((c) => c.id)).toEqual(['scraper-now'])
    expect(report.checks[1]).toMatchObject({ live: false, versions: 'Playwright 1.60.0, Ubuntu 26.04' })
  })

  it('has the same checks as the workflow', () => {
    const ids = [...yml.matchAll(/\{ id: ([\w-]+),/g)].map((m) => m[1])
    expect(ids).toEqual(CHECKS.map((c) => c.id))
  })

  it('tests "as it runs now" on the machine the deal scrape really uses', () => {
    const scrape = readFileSync(path.join(WORKFLOWS, 'scrape-ingest.yml'), 'utf-8')
    const live = scrape.match(/^\s*runs-on:\s*(\S+)/m)?.[1]
    expect(yml).toContain(`{ id: scraper-now, os: ${live}, versions: pinned }`)
  })

  it('does not redeploy the site when it saves its report', () => {
    expect(yml).toMatch(/git commit -m '[^']*\[skip render\]'/)
  })
})
