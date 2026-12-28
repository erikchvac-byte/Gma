import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// ADR-128. Dutchie is collected in opening hours, the calculation follows an hour later, and both
// keep that clock time when the clocks change.
const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../scripts')
const read = (file: string) => readFileSync(path.join(SCRIPTS, file), 'utf-8')

describe.each([
  ['setup-dutchie-task.ps1', '10:00'],
  ['setup-derive-task.ps1', '11:00'],
])('%s', (file, time) => {
  it(`sets the task to ${time}`, () => {
    expect(read(file)).toMatch(new RegExp(`\\$TaskTime\\s+= '${time}'`))
  })

  // Only builds the trigger object; it registers nothing.
  it.runIf(process.platform === 'win32')('gives the task a clock time without a time difference', () => {
    const lines = read(file).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\$trigger\b/.test(l))
    expect(lines.length).toBe(2)
    const res = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `$TaskTime = '${time}'; ${lines.join('; ')}; $trigger.StartBoundary`],
      { encoding: 'utf-8' },
    )
    expect(res.stderr).toBe('')
    expect(res.stdout.trim()).toMatch(new RegExp(`^\\d{4}-\\d\\d-\\d\\dT${time}:00$`))
  })
})
