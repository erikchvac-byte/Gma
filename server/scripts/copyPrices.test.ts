import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProductRecord } from '../types/index.js'
import { ensureLookBack, recordStoreReadings } from '../utils/lookBack.js'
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

it('refuses a file in which the things beside the prices got fewer (ADR-148)', async () => {
  read('2027-01-01')
  const open = openProductsDb(db)
  ensureLookBack(open)
  recordStoreReadings(open, { a: { status: 'whole', products: 2, missed: 0 } }, '2027-01-01T18:00:00.000Z')
  open.close()
  expect((await copy('2027-01-01T19:00:00Z')).copy?.beside).toMatchObject({ store_reading: 1, deal_reading: 0 })
  const again = openProductsDb(db)
  again.exec('DELETE FROM store_reading')
  again.close()
  await expect(copy('2027-01-02T19:00:00Z')).rejects.toThrow('0 rows in store_reading, but an earlier copy has 1')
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

describe('one full copy a month, and small ones that go with it', () => {
  const since = 'prices-2027-01-02-110000-since-2027-01-01-110000.db.gz'

  it('gives back exactly the same history from a small copy and its full one', async () => {
    read('2027-01-01')
    const full = (await copy('2027-01-01T19:00:00Z')).copy!
    read('2027-01-02', ['a', 'b', 'c'])
    const open = openProductsDb(db)
    ensureLookBack(open)
    recordStoreReadings(open, { a: { status: 'whole', products: 3, missed: 0 } }, '2027-01-02T18:00:00.000Z')
    open.exec("UPDATE product SET name = 'New name' WHERE productId = 'a'")
    open.close()
    const small = (await copy('2027-01-02T19:00:00Z')).copy!
    expect(small).toMatchObject({ file: since, since: full.file, rows: 5, products: 3 })

    const back = path.join(dir, 'back.db')
    expect(await restoreCopy(path.join(to, since), back)).toMatchObject({ rows: 5, products: 3, beside: { store_reading: 1 } })
    expect(readProductsFromDbPath(back)).toEqual(readProductsFromDbPath(db))
    const [a, b] = [new DatabaseSync(back), new DatabaseSync(db)]
    for (const sql of ['SELECT * FROM observation ORDER BY id', "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"]) {
      expect(a.prepare(sql).all()).toEqual(b.prepare(sql).all())
    }
    a.close()
    b.close()
    expect(readdirSync(dir).filter((f) => f.endsWith('.part'))).toEqual([])

    rmSync(path.join(to, full.file))
    await expect(restoreCopy(path.join(to, since), path.join(dir, 'again.db'))).rejects.toThrow(`goes with ${full.file}, which is not in the same folder`)
  })

  it('also when the price file got a new column after the full copy', async () => {
    read('2027-01-01')
    const old = new DatabaseSync(db)
    old.exec('ALTER TABLE observation DROP COLUMN potency_json')
    old.close()
    await copy('2027-01-01T19:00:00Z')
    read('2027-01-02')
    const small = (await copy('2027-01-02T19:00:00Z')).copy!
    expect(small.since).toBeDefined()
    const back = path.join(dir, 'back.db')
    await restoreCopy(path.join(to, small.file), back)
    const [a, b] = [new DatabaseSync(back), new DatabaseSync(db)]
    const sql = 'SELECT observedAt, potency_json FROM observation ORDER BY id'
    expect(a.prepare(sql).all()).toEqual(b.prepare(sql).all())
    a.close()
    b.close()
  })

  it('makes a full copy again in a new month, when the full one is gone, and when old rows changed', async () => {
    read('2027-01-01')
    read('2027-01-02')
    await copy('2027-01-02T19:00:00Z')
    read('2027-02-01')
    expect((await copy('2027-02-01T19:00:00Z')).copy!.since).toBeUndefined()
    read('2027-02-02')
    const small = (await copy('2027-02-02T19:00:00Z')).copy!
    expect(small.since).toBe('prices-2027-02-01-110000.db.gz')
    rmSync(path.join(to, small.since!))
    read('2027-02-03')
    expect((await copy('2027-02-03T19:00:00Z')).copy).toMatchObject({ file: 'prices-2027-02-03-110000.db.gz', rows: 10 })

    const open = openProductsDb(db)
    open.exec('DELETE FROM observation WHERE id = 1')
    open.close()
    read('2027-02-04')
    const full = (await copy('2027-02-04T19:00:00Z')).copy!
    expect(full.since).toBeUndefined()
    expect(await restoreCopy(path.join(to, full.file), path.join(dir, 'back.db'))).toMatchObject({ rows: 11 })
  })

  it('does not build on the first copies, which did not say what their last row was', async () => {
    read('2027-01-01')
    await copy('2027-01-01T19:00:00Z')
    const list = readList(to)
    delete list[0].lastRow
    writeFileSync(path.join(to, 'copies.json'), JSON.stringify({ copies: list }))
    read('2027-01-02')
    expect((await copy('2027-01-02T19:00:00Z')).copy).toMatchObject({ rows: 4, file: 'prices-2027-01-02-110000.db.gz' })
  })
})

it('keeps the last 7 days, the newest 2 full copies and the full ones the others need, and touches only its own copies', async () => {
  const at = (file: string, madeAt: string, since?: string) => ({ file, madeAt, since }) as Copy
  expect([...copiesToKeep([
    at('nov', '2026-11-01 11'), at('dec', '2026-12-01 11'), at('jan', '2027-01-01 11'), at('jan again', '2027-01-03 11'),
    ...Array.from({ length: 12 }, (_, i) => at(`d${i + 1}`, `2027-01-${String(i + 1).padStart(2, '0')} 12`, i + 1 === 8 ? 'dec' : 'jan again')),
    at('d12 later', '2027-01-12 15', 'jan again'),
  ])].sort()).toEqual(['d10', 'd11', 'd12 later', 'd6', 'd7', 'd8', 'd9', 'dec', 'jan', 'jan again'])

  mkdirSync(to)
  writeFileSync(path.join(to, 'something of Erik.db.gz'), 'x')
  writeFileSync(path.join(to, 'prices-2020-01-01-000000.db.gz'), 'not in the list')
  for (let d = 1; d <= 9; d++) {
    read(`2027-01-0${d}`)
    await copy(`2027-01-0${d}T19:00:00Z`)
  }
  expect(files()).toEqual([
    'prices-2020-01-01-000000.db.gz', 'prices-2027-01-01-110000.db.gz',
    ...[3, 4, 5, 6, 7, 8, 9].map((d) => `prices-2027-01-0${d}-110000-since-2027-01-01-110000.db.gz`), 'something of Erik.db.gz',
  ])
  expect(readList(to).map((c) => c.rows)).toEqual([2, 6, 8, 10, 12, 14, 16, 18])
})

// The real script, apart from the project's scripts folder so that it finds no task-alert.ps1 to start. Its
// folder holds the real copy script and a stand-in for keepHistoryRun.ts, which would go to the network.
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
const hasShell = spawnSync(shell, ['-NoProfile', '-Command', 'exit 0']).status === 0
describe.skipIf(!hasShell)('copy-prices-local.ps1', { timeout: 60_000 }, () => {
  const server = () => path.join(dir, 'worktree/server')
  const keeping = (code: string) => writeFileSync(path.join(server(), 'scripts/keepHistoryRun.ts'), code)
  beforeEach(() => {
    mkdirSync(path.join(server(), 'scripts'), { recursive: true })
    symlinkSync(path.join(REPO, 'server/node_modules'), path.join(server(), 'node_modules'), 'junction')
    const real = path.join(REPO, 'server/scripts/copyPricesRun.ts')
    writeFileSync(path.join(server(), 'package.json'), '{"type":"module"}')
    writeFileSync(path.join(server(), 'scripts/copyPricesRun.ts'), `process.argv[1] = ${JSON.stringify(real)}\nawait import(${JSON.stringify(pathToFileURL(real).href)})\n`)
    keeping("console.log('kept', process.argv.slice(2).join(' '))")
  })
  afterEach(() => unlinkSync(path.join(server(), 'node_modules'))) // the link only, before the folder goes

  const run = (...args: string[]) => {
    copyFileSync(path.join(REPO, 'scripts/copy-prices-local.ps1'), path.join(dir, 'copy.ps1'))
    return spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'copy.ps1'), '-WorktreePath', path.join(dir, 'worktree'), '-DbPath', db, '-CopyFolder', to, '-StateDir', path.join(dir, 'state'), ...args], { encoding: 'utf-8' })
  }
  const state = () => JSON.parse(readFileSync(path.join(dir, 'state/state.json'), 'utf-8').replace(/^\uFEFF/, ''))

  it('looks without changing anything, copies, and writes down a failure', () => {
    read('2027-01-01')
    const look = run('-Look')
    expect(look.status, look.stdout + look.stderr).toBe(0)
    expect(look.stdout).toContain('2 products, 2 price rows, 1 days, 2027-01-01 to 2027-01-01')
    expect(existsSync(to)).toBe(false)
    expect(existsSync(path.join(dir, 'state/state.json'))).toBe(false)

    const first = run()
    expect(first.status, first.stdout + first.stderr).toBe(0)
    expect(first.stdout).toContain(`kept --db ${db} --repo`)
    expect(files()).toHaveLength(1)
    expect(state()).toMatchObject({ problem: null, endedAt: expect.any(String) })

    // Something that could not be added is reported, and the copy is made all the same
    keeping("console.log('ERROR: gas price not saved: timeout'); process.exitCode = 1")
    read('2027-01-02')
    expect(run().status).toBe(1)
    expect(state().problem).toBe('gas price not saved: timeout')
    expect(readList(to).map((c) => c.rows)).toEqual([2, 4]) // the full copy, and the small one that goes with it

    rmSync(db)
    expect(run().status).toBe(1)
    expect(state().problem).toContain('the price file is not there')
  })
})
