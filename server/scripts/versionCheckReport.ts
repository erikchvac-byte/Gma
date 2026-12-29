import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// ADR-122: turns the results of the monthly version-check workflow into .github/version-check.json,
// which scripts/task-alert.ps1 reads on Q; it shows a failed `live` check only (ADR-149). Run with plain `node`, which strips the types,
// so it must not import project files or use syntax that needs compiling.

// The one list of checks: the workflow's matrix uses the same ids (guard-tested). `live` marks what
// the site runs on today, where a failure is a problem now and not only for a later update.
export const CHECKS = [
  { id: 'scraper-now', label: 'The deal scraper as it runs now', live: true },
  { id: 'scraper-new-ubuntu', label: "The deal scraper on GitHub's newest Ubuntu", live: false },
  { id: 'scraper-new-packages', label: 'The deal scraper with the newest packages and browser', live: false },
  { id: 'scraper-new-both', label: 'The deal scraper with both of those', live: false },
  { id: 'site-now', label: 'The website as it runs now', live: true },
  { id: 'site-new-packages', label: 'The website with the newest packages', live: false },
  { id: 'site-new-node', label: 'The website on the newest long-term Node', live: false },
] as const

export interface VersionCheckReport {
  ranAt: string
  run: string
  checks: { id: string; label: string; live: boolean; ok: boolean; versions: string }[]
}

// `read` returns a check's result file, or null when there is none. A check without a readable
// result did not finish, and that counts as failed.
export function buildReport(read: (id: string) => string | null, ranAt: string, run: string): VersionCheckReport {
  return {
    ranAt,
    run,
    checks: CHECKS.map((check) => {
      let result: { ok?: unknown; versions?: unknown } = {}
      try {
        result = JSON.parse(read(check.id) ?? '{}')
      } catch {
        // left empty: counts as failed
      }
      return {
        ...check,
        ok: result.ok === true,
        // Windows PowerShell reads this file through the console's code page: keep it ASCII.
        versions: String(result.versions ?? '').replace(/[^\x20-\x7e]/g, ''),
      }
    }),
  }
}

// CLI only when executed directly (not when imported by tests): <results dir> <output file>
const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  const [resultsDir, outFile] = process.argv.slice(2)
  if (!resultsDir || !outFile) {
    console.error('usage: versionCheckReport.ts <results dir> <output file>')
    process.exit(1)
  }
  const report = buildReport(
    (id) => {
      const file = path.join(resultsDir, `${id}.json`)
      return existsSync(file) ? readFileSync(file, 'utf-8') : null
    },
    new Date().toISOString(),
    process.env.RUN_URL ?? '',
  )
  writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`)
  for (const c of report.checks) console.log(`${c.ok ? 'works' : 'FAILS'}  ${c.label}  ${c.versions}`)
}
