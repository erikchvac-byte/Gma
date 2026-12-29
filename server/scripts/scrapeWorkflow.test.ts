import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// ADR-119: the hourly deal scrape stopped for two months when GitHub moved `ubuntu-latest`
// to a release the pinned Playwright cannot install Chromium on.
describe('scrape-ingest.yml runner', () => {
  const yml = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../.github/workflows/scrape-ingest.yml'),
    'utf-8',
  )

  it('pins every job to one named Ubuntu release, never the moving ubuntu-latest', () => {
    const runners = [...yml.matchAll(/^\s*runs-on:\s*(\S+)/gm)].map((m) => m[1])
    expect(runners.length).toBeGreaterThan(0)
    expect(new Set(runners).size).toBe(1)
    expect(runners[0]).toMatch(/^ubuntu-\d+\.\d+$/)
  })

  // The monthly test's "as it runs now" says nothing about the live job unless it uses the same release.
  it('is the release the monthly version test calls "as it runs now"', () => {
    const check = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../.github/workflows/version-check.yml'),
      'utf-8',
    )
    const now = check.match(/id: scraper-now, os: (\S+), versions: pinned/)?.[1]
    expect(now).toBe(yml.match(/^\s*runs-on:\s*(\S+)/m)?.[1])
  })

  // ADR-150: 1.66.1 is the first version this project tested on Ubuntu 26.04; 1.60.0 fails there.
  it('has a Playwright version that works on that release', () => {
    const req = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scraper-svc/requirements.txt'),
      'utf-8',
    )
    const [, major, minor] = req.match(/^playwright==(\d+)\.(\d+)\./m) ?? []
    if (yml.includes('runs-on: ubuntu-26.04')) expect(Number(major) * 1000 + Number(minor)).toBeGreaterThanOrEqual(1066)
  })

  // On December 28, 2026 one of them had doubled Windows line ends (CR CR LF), so git stored it with
  // plain ones. Git on GitHub's machines then sees it as changed, `git pull --rebase` refuses to start,
  // and the fresh deals are not saved (ADR-146). Plain ones in a copy on Windows are fine.
  it.each(['package-lock.json', 'client/package-lock.json', 'server/package-lock.json'])('%s has no doubled line ends', (file) => {
    const text = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../..', file), 'utf-8')
    expect(text.includes('\r\r')).toBe(false)
  })
})
