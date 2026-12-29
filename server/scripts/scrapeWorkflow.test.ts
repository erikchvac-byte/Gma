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

  // On December 28, 2026 one of them had doubled Windows line ends (CR CR LF), so git stored it with
  // plain ones. Git on GitHub's machines then sees it as changed, `git pull --rebase` refuses to start,
  // and the fresh deals are not saved (ADR-146). Plain ones in a copy on Windows are fine.
  it.each(['package-lock.json', 'client/package-lock.json', 'server/package-lock.json'])('%s has no doubled line ends', (file) => {
    const text = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../..', file), 'utf-8')
    expect(text.includes('\r\r')).toBe(false)
  })
})
