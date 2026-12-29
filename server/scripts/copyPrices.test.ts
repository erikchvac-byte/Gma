import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProductRecord } from '../types/index.js'
import { appendObservations, openProductsDb, readProductsFromDbPath } from '../utils/productsDb.js'
import { copiesToKeep, copyPrices, readList, restoreCopy, type Copy } from './copyPricesRun.js'

// ADR-147
let dir: string
let db: string
let to: string
const work = () => path.join(dir, 'work')
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'price-copy-'))
  db = path.join(dir, 'products.db')
  mkdirSync(path.join(dir, 'My Drive'))
  to = path.join(dir, 'My Drive', 'history')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const record = (id: string, observedAt: string): ProductRecord => ({
  productId: id, dispensaryId: 'store', name: `Product ${id}`, category: 'Flower', brand: null, strainType: null,
  packCount: null, thc: { min: 20, max: 22, unit: '%' } as never, cbd: null, totalTerpenes: null, effects: null, subcategory: null, flags: [],
  history: [{ observedAt, special: false, options: [] }],
})
function read(day: string, ids = ['a', 'b'], file = db) {
  const open = openProductsDb(file)
  appendObservations(open, ids.map((id) => record(id, `${day}T18:00:00.000Z`)), `${day}T18:00:00.000Z`)
  open.close()
}
const copy = (now: string) => copyPrices({ db, to, work: work(), now: new Date(now) })
const files = () => readdirSync(to).filter((f) => f.endsWith('.gz')).sort()

it('makes a copy that gives back exactly the same history', async () => {
  read('2027-01-01')
  read('2027-01-02')
  const r = await copy('2027-01-02T19:05:06Z')
  expect(r.copy).toMatchObject({ file: 'prices-2027-01-02-110506.db.gz', madeAt: '2027-01-02 11:05:06', products: 2, rows: 4, days: 2, firstDay: '2027-01-01', lastDay: '2027-01-02' })
  expect(readdirSync(to)).toHaveLength(3) // the copy, the list and the read-me
  expect(readdirSync(work())).toEqual([])

  const back = path.join(dir, 'back.db')
  expect(await restoreCopy(path.join(to, r.copy!.file), back)).toMatchObject({ rows: 4 })
  expect(readProductsFromDbPath(back)).toEqual(readProductsFromDbPath(db))
  await expect(restoreCopy(path.join(to, r.copy!.file), back)).rejects.toThrow('already exists')
})

it('includes rows another program has just written and still holds open', async () => {
  read('2027-01-01')
  const open = openProductsDb(db)
  try {
    appendObservations(open, [record('c', '2027-01-02T18:00:00.000Z')], 'x')
    expect(existsSync(`${db}-wal`)).toBe(true) // the new row is only in here
    expect((await copy('2027-01-02T19:00:00Z')).copy).toMatchObject({ products: 3, rows: 3 })
  } finally {
    open.close()
  }
})

it('makes no second copy when nothing is new, but does when the first one is gone', async () => {
  read('2027-01-01')
  const first = await copy('2027-01-01T19:00:00Z')
  expect((await copy('2027-01-02T19:00:00Z')).copy).toBeNull()
  rmSync(path.join(to, first.copy!.file))
  expect((await copy('2027-01-03T19:00:00Z')).copy).not.toBeNull()
})

describe('a bad price file never replaces a good copy', () => {
  beforeEach(async () => {
    for (const d of ['01', '02', '03']) read(`2027-01-${d}`)
    await copy('2027-01-03T19:00:00Z')
  })
  const refuses = async (why: string) => {
    const before = files()
    await expect(copy('2027-01-04T19:00:00Z')).rejects.toThrow(why)
    expect(files()).toEqual(before)
    expect(readList(to)).toHaveLength(1)
    expect(readdirSync(to).filter((f) => f.endsWith('.part'))).toEqual([])
  }
  const replaceWith = (fill: () => void) => {
    for (const f of [db, `${db}-wal`, `${db}-shm`]) rmSync(f, { force: true })
    fill()
  }

  it('missing', () => { rmSync(db); return refuses('is not there') })
  it('empty', () => { replaceWith(() => openProductsDb(db).close()); return refuses('is empty') })
  it('fewer rows', () => { replaceWith(() => read('2027-01-04')); return refuses('lost data: 2 price rows, but an earlier copy has 6') })
  it('more rows, but the old days are gone', () => {
    replaceWith(() => { for (const d of ['04', '05', '06']) read(`2027-01-${d}`, ['a', 'b', 'c', 'd']) })
    return refuses('starts 2027-01-04, but an earlier copy starts 2027-01-01')
  })
  it('damaged', () => {
    replaceWith(() => writeFileSync(db, 'this is not a database, only text that is long enough to look like something'.repeat(20)))
    return refuses('not a database')
  })
})

it('stops when Google Drive is not there, and does not make its folder', async () => {
  read('2027-01-01')
  rmSync(path.join(dir, 'My Drive'), { recursive: true })
  await expect(copy('2027-01-01T19:00:00Z')).rejects.toThrow('Google Drive is not there')
  expect(existsSync(path.join(dir, 'My Drive'))).toBe(false)
})

it('stops when the list of copies cannot be read, instead of starting over', async () => {
  read('2027-01-01')
  await copy('2027-01-01T19:00:00Z')
  writeFileSync(path.join(to, 'copies.json'), '{"copies"')
  read('2027-01-02')
  await expect(copy('2027-01-02T19:00:00Z')).rejects.toThrow()
  expect(files()).toHaveLength(1)
})

it('keeps the last 7 days and the newest of every month, and touches only its own copies', async () => {
  const at = (madeAt: string) => ({ file: madeAt, madeAt }) as Copy
  const days = ['2026-12-30 11:00:00', '2026-12-31 11:00:00', ...Array.from({ length: 12 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')} 11:00:00`), '2027-01-12 15:00:00']
  expect([...copiesToKeep(days.map(at))].sort()).toEqual([
    '2026-12-31 11:00:00', ...['06', '07', '08', '09', '10', '11'].map((d) => `2027-01-${d} 11:00:00`), '2027-01-12 15:00:00',
  ])

  mkdirSync(to)
  writeFileSync(path.join(to, 'something of Erik.db.gz'), 'x')
  writeFileSync(path.join(to, 'prices-2020-01-01-000000.db.gz'), 'not in the list')
  for (let d = 1; d <= 9; d++) {
    read(`2027-01-0${d}`)
    await copy(`2027-01-0${d}T19:00:00Z`)
  }
  expect(files()).toEqual(['prices-2020-01-01-000000.db.gz', ...[3, 4, 5, 6, 7, 8, 9].map((d) => `prices-2027-01-0${d}-110000.db.gz`), 'something of Erik.db.gz'])
  expect(readList(to).map((c) => c.rows)).toEqual([6, 8, 10, 12, 14, 16, 18])
})

// The real script, apart from the project's scripts folder so that it finds no task-alert.ps1 to start.
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
const hasShell = spawnSync(shell, ['-NoProfile', '-Command', 'exit 0']).status === 0
describe.skipIf(!hasShell)('copy-prices-local.ps1', { timeout: 60_000 }, () => {
  const run = (...args: string[]) => {
    copyFileSync(path.join(REPO, 'scripts/copy-prices-local.ps1'), path.join(dir, 'copy.ps1'))
    return spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'copy.ps1'), '-WorktreePath', REPO, '-DbPath', db, '-CopyFolder', to, '-StateDir', path.join(dir, 'state'), ...args], { encoding: 'utf-8' })
  }
  const state = () => JSON.parse(readFileSync(path.join(dir, 'state/state.json'), 'utf-8').replace(/^\uFEFF/, ''))

  it('looks without changing anything, copies, and writes down a failure', () => {
    read('2027-01-01')
    const look = run('-Look')
    expect(look.status, look.stdout + look.stderr).toBe(0)
    expect(look.stdout).toContain('2 products, 2 price rows, 1 days, 2027-01-01 to 2027-01-01')
    expect(existsSync(to)).toBe(false)
    expect(existsSync(path.join(dir, 'state/state.json'))).toBe(false)

    expect(run().status).toBe(0)
    expect(files()).toHaveLength(1)
    expect(state()).toMatchObject({ problem: null, endedAt: expect.any(String) })

    rmSync(db)
    expect(run().status).toBe(1)
    expect(state().problem).toContain('the price file is not there')
  })
})
