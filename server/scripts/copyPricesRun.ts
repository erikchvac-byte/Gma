import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { createGunzip, createGzip } from 'node:zlib'
import { openProductsDb } from '../utils/productsDb.js'
import { readXlsx } from '../utils/xlsx.js'

// ADR-147: copies products.db, the only place the price history exists, into a folder of Erik's
// Google Drive. Runs on Q after the daily price run (scripts/copy-prices-local.ps1). No network, no AI:
// Google Drive for desktop sends the folder to Drive by itself.
//
// Once a month it copies everything. On the other days it copies everything but the price rows that the
// month's full copy already has: what is replaced stays in Drive's trash for 30 days and counts as used
// space there, so a daily copy of the whole history would fill the account within months.
//
//   npx tsx scripts/copyPricesRun.ts --db <products.db> --to <folder> --work <local folder>
//   npx tsx scripts/copyPricesRun.ts --look --db <products.db> --to <folder>          (changes nothing)
//   npx tsx scripts/copyPricesRun.ts --restore <copy.db.gz> --as <new file.db>

export const LIST_FILE = 'copies.json'
export const README_FILE = 'READ ME - what these files are.txt'
const COPY_NAME = /^prices-\d{4}-\d{2}-\d{2}-\d{6}(?:-since-(\d{4}-\d{2}-\d{2}-\d{6}))?\.db\.gz$/
const KEEP_DAYS = 7
const KEEP_FULL = 2
const BESIDE = ['store_reading', 'deal_reading', 'gas_price_week', 'county_sales'] // only ever added to, like the prices

export interface Counts {
  products: number
  rows: number // price rows: one per product and reading
  days: number
  firstDay: string | null
  lastDay: string | null
  beside?: Record<string, number> // rows in the other tables (ADR-148)
}
export interface Copy extends Counts {
  file: string
  madeAt: string // Pacific, like the file name
  bytes: number
  unpackedBytes: number
  sha256: string // of the .gz
  lastRow?: number // id of its newest price row; the first copy ever made doesn't have it
  since?: string // the full copy this one goes with. A full copy has none
}

const README = `These files are copies of the price history of gmaslist.com.

A script on Erik's PC makes one after each daily price run. It checks every copy
before it counts. The first copy of a month holds the whole history. A copy with
"since" in its name holds what came after the full copy named there, so the two
belong together. The last ${KEEP_DAYS} days and the newest ${KEEP_FULL} full copies are kept, and only
older copies that the script made itself are removed.

${LIST_FILE} says what is in each copy. Leave it here: the script compares every new
copy with it, so that an empty or damaged file can't push out the good ones.

To get the prices back, tell Claude, or see "Getting the prices back" in
docs/products-local-sqlite-ingest.md of the project. The files also open with any
program for .gz files (7-Zip, for example); inside is an ordinary SQLite database.
`

const pacific = (now: Date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(now).map((x) => [x.type, x.value]),
  )
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` }
}

export function countHistory(db: DatabaseSync, from = 'main'): Counts {
  const one = (sql: string) => db.prepare(sql).get() as Record<string, number | string | null>
  const o = one(
    `SELECT COUNT(*) AS n, COUNT(DISTINCT substr(observedAt, 1, 10)) AS d, MIN(observedAt) AS a, MAX(observedAt) AS b FROM ${from}.observation`,
  )
  const beside = Object.fromEntries(
    BESIDE.filter((t) => db.prepare(`SELECT 1 FROM ${from}.sqlite_master WHERE type = 'table' AND name = ?`).get(t)).map((t) => [t, Number(one(`SELECT COUNT(*) AS n FROM ${from}.${t}`).n)]),
  )
  return {
    products: Number(one(`SELECT COUNT(*) AS n FROM ${from}.product`).n),
    rows: Number(o.n),
    days: Number(o.d),
    firstDay: o.a ? String(o.a).slice(0, 10) : null,
    lastDay: o.b ? String(o.b).slice(0, 10) : null,
    beside,
  }
}

function intact(db: DatabaseSync, which = 'main'): void {
  const res = db.prepare(`PRAGMA ${which}.integrity_check`).all() as { integrity_check: string }[]
  if (res.length !== 1 || res[0].integrity_check !== 'ok') {
    throw new Error(`the file is damaged: ${res.slice(0, 3).map((r) => r.integrity_check).join('; ')}`)
  }
}

function checkedCounts(file: string): Counts {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    intact(db)
    return countHistory(db)
  } finally {
    db.close()
  }
}

const tablesIn = (db: DatabaseSync, which: string) =>
  db.prepare(`SELECT name, sql FROM ${which}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string; sql: string }[]

const columnsOf = (db: DatabaseSync, which: string, table: string) =>
  (db.prepare(`SELECT name FROM pragma_table_info(?, ?)`).all(table, which) as { name: string }[]).map((c) => c.name)

const both = (file: string, other: string): DatabaseSync => {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false })
  try {
    db.exec('PRAGMA busy_timeout = 60000')
    db.prepare('ATTACH ? AS src').run(other)
    return db
  } catch (err) {
    db.close() // Windows can't remove a file that is still open
    throw err
  }
}

// Writes everything in the price file, as it is at one moment, to a new file: with every price row, or with
// those after the full copy `base`. Without the indexes, which take a third of the room and are made again
// from the rows. SQLite does the reading, so rows that still wait in the second file (-wal) are in it.
function writeCopy(from: string, to: string, earlier: Copy[], base: Copy | null): { counts: Counts; lastRow: number } | 'other rows' {
  const db = both(to, from)
  try {
    db.exec('PRAGMA main.journal_mode = OFF; PRAGMA main.synchronous = OFF; BEGIN')
    intact(db, 'src')
    const counts = countHistory(db, 'src')
    if (!counts.rows || !counts.products) throw new Error('the price file is empty. No copy was made; the earlier copies are untouched')
    for (const before of earlier) {
      const why = shrunk(counts, before)
      if (why) throw new Error(`the price file lost data: ${why} (${before.file}). No copy was made; the earlier copies are untouched`)
    }
    for (const t of tablesIn(db, 'src')) {
      db.exec(t.sql)
      db.exec(`INSERT INTO main.${t.name} SELECT * FROM src.${t.name}${t.name === 'observation' ? ` WHERE id > ${base?.lastRow ?? 0}` : ''}`)
    }
    db.exec('COMMIT')
    intact(db)
    const written = countHistory(db)
    if (written.rows + (base?.rows ?? 0) !== counts.rows) {
      if (base) return 'other rows' // rows were taken out or put in below the full copy's last one
      throw new Error(`the copy has ${written.rows} price rows, the price file ${counts.rows}`)
    }
    const { id } = db.prepare('SELECT MAX(id) AS id FROM src.observation').get() as { id: number }
    return { counts, lastRow: id }
  } finally {
    db.close()
  }
}

export function readList(folder: string): Copy[] {
  const file = path.join(folder, LIST_FILE)
  if (!existsSync(file)) return []
  const list = JSON.parse(readFileSync(file, 'utf-8')) as { copies: Copy[] }
  if (!Array.isArray(list?.copies)) throw new Error(`${LIST_FILE} in the Drive folder can't be read`)
  return list.copies
}

// What is wrong with a new file compared with a copy made before it. The history only ever grows.
export function shrunk(now: Counts, before: Counts): string | null {
  if (now.rows < before.rows) return `${now.rows} price rows, but an earlier copy has ${before.rows}`
  if (now.products < before.products) return `${now.products} products, but an earlier copy has ${before.products}`
  if (now.days < before.days) return `${now.days} days, but an earlier copy has ${before.days}`
  if ((now.firstDay ?? '9') > (before.firstDay ?? '9')) return `starts ${now.firstDay}, but an earlier copy starts ${before.firstDay}`
  if ((now.lastDay ?? '') < (before.lastDay ?? '')) return `ends ${now.lastDay}, but an earlier copy ends ${before.lastDay}`
  for (const [table, n] of Object.entries(before.beside ?? {})) {
    if ((now.beside?.[table] ?? 0) < n) return `${now.beside?.[table] ?? 0} rows in ${table}, but an earlier copy has ${n}`
  }
  return null
}

// The newest copy of each of the last 7 days that have one, the newest 2 full copies, and every full copy
// that a kept one needs.
export function copiesToKeep(copies: Copy[]): Set<string> {
  const newestFirst = [...copies].sort((a, b) => b.madeAt.localeCompare(a.madeAt))
  const byDay = new Map<string, string>()
  for (const c of newestFirst) {
    const day = c.madeAt.slice(0, 10)
    if (!byDay.has(day) && byDay.size < KEEP_DAYS) byDay.set(day, c.file)
  }
  const days = new Set(byDay.values())
  const needed = copies.flatMap((c) => (days.has(c.file) && c.since ? [c.since] : []))
  return new Set([...days, ...needed, ...newestFirst.filter((c) => !c.since).slice(0, KEEP_FULL).map((c) => c.file)])
}

function hashing(): { through: Transform; hash: () => string; bytes: () => number } {
  const h = createHash('sha256')
  let n = 0
  const through = new Transform({
    transform(chunk: Buffer, _enc, done) {
      h.update(chunk)
      n += chunk.length
      done(null, chunk)
    },
  })
  let out: string | null = null
  return { through, hash: () => (out ??= h.digest('hex')), bytes: () => n }
}

export interface CopyResult {
  copy: Copy | null // null: nothing new since the last copy
  removed: string[]
  copies: Copy[]
}

export async function copyPrices(o: { db: string; to: string; work: string; now?: Date }): Promise<CopyResult> {
  if (!existsSync(o.db)) throw new Error(`the price file is not there: ${o.db}`)
  // Made only inside an existing Drive, or the copies would land on the PC while Drive is not running.
  if (!existsSync(path.dirname(o.to))) throw new Error(`Google Drive is not there (${path.dirname(o.to)}). Is Google Drive for desktop running?`)
  mkdirSync(o.to, { recursive: true })
  mkdirSync(o.work, { recursive: true })
  const copies = readList(o.to)
  const { date, time } = pacific(o.now ?? new Date())
  const plain = path.join(o.work, 'copy.db')
  const packed = path.join(o.work, 'copy.db.gz')
  const arriving = path.join(o.to, `prices-${date}.part`)
  const clean = () => [plain, `${plain}-journal`, packed].forEach((f) => rmSync(f, { force: true }))
  clean()
  try {
    const last = [...copies].sort((a, b) => b.madeAt.localeCompare(a.madeAt))[0]
    const there = (file?: string) => file !== undefined && existsSync(path.join(o.to, file))
    let base = copies.find((c) => !c.since && c.lastRow !== undefined && c.madeAt.slice(0, 7) === date.slice(0, 7) && there(c.file)) ?? null
    let made = writeCopy(o.db, plain, copies, base)
    if (made === 'other rows') {
      base = null
      clean()
      made = writeCopy(o.db, plain, copies, null)
      if (made === 'other rows') throw new Error('the price file changed while it was copied')
    }
    const { counts, lastRow } = made
    if (last && last.lastRow === lastRow && shrunk(last, counts) === null && there(last.file) && (!last.since || there(last.since))) {
      return { copy: null, removed: [], copies }
    }
    const name = `prices-${date}-${time.replace(/:/g, '')}${base ? `-since-${base.file.slice(7, 24)}` : ''}.db.gz`

    const plainHash = hashing()
    const packedHash = hashing()
    await pipeline(createReadStream(plain), plainHash.through, createGzip(), packedHash.through, createWriteStream(packed))

    // Into the folder under a passing name, read back from there and unpacked, and only then its real name.
    await pipeline(createReadStream(packed), createWriteStream(arriving))
    const back = hashing()
    const unpacked = hashing()
    await pipeline(createReadStream(arriving), back.through, createGunzip(), unpacked.through, async (source) => {
      for await (const _ of source) { /* only counted */ }
    })
    if (back.hash() !== packedHash.hash() || unpacked.hash() !== plainHash.hash()) throw new Error('the copy in the Drive folder differs from the original')
    renameSync(arriving, path.join(o.to, name))

    const copy: Copy = { file: name, madeAt: `${date} ${time}`, ...counts, bytes: packedHash.bytes(), unpackedBytes: plainHash.bytes(), sha256: packedHash.hash(), lastRow, ...(base && { since: base.file }) }
    const all = [...copies, copy]
    const keep = copiesToKeep(all)
    const removed: string[] = []
    const left = all.filter((c) => {
      if (keep.has(c.file) || !COPY_NAME.test(c.file)) return true
      rmSync(path.join(o.to, c.file), { force: true })
      removed.push(c.file)
      return false
    })
    writeFileSync(path.join(o.to, LIST_FILE), JSON.stringify({ copies: left }, null, 2))
    writeFileSync(path.join(o.to, README_FILE), README.replace(/\n/g, '\r\n'))
    return { copy, removed, copies: left }
  } finally {
    clean()
    rmSync(arriving, { force: true })
  }
}

// Puts the history together in a new file, never over one that exists: from a full copy, or from a copy
// "since" and the full copy it names, which has to be in the same folder. Returns what is in it.
export async function restoreCopy(from: string, as: string): Promise<Counts> {
  if (existsSync(as)) throw new Error(`${as} already exists. Nothing is written over`)
  const unpack = (file: string, to: string) => pipeline(createReadStream(file), createGunzip(), createWriteStream(to, { flags: 'wx' }))
  const since = COPY_NAME.exec(path.basename(from))?.[1]
  const full = since ? path.join(path.dirname(from), `prices-${since}.db.gz`) : from
  if (!existsSync(full)) throw new Error(`this copy goes with ${path.basename(full)}, which is not in the same folder`)
  await unpack(full, as)
  openProductsDb(as).close() // makes the indexes, and any column that came after this full copy
  if (since) {
    const part = `${as}.part`
    await unpack(from, part)
    const db = both(as, part)
    try {
      db.exec('BEGIN')
      for (const t of tablesIn(db, 'src')) {
        if (t.name !== 'observation') db.exec(`DROP TABLE IF EXISTS main.${t.name}; ${t.sql}`)
        const columns = columnsOf(db, 'src', t.name).join(', ')
        db.exec(`INSERT INTO main.${t.name} (${columns}) SELECT ${columns} FROM src.${t.name}`)
      }
      db.exec('COMMIT')
    } finally {
      db.close()
    }
    rmSync(part)
    openProductsDb(as).close() // the replaced tables get their indexes too
  }
  const counts = checkedCounts(as)
  const listed = readList(path.dirname(from)).find((c) => c.file === path.basename(from))
  const why = listed && (shrunk(counts, listed) ?? shrunk(listed, counts))
  if (why) throw new Error(`what came out of the copy is not what ${LIST_FILE} says: ${why}`)
  return counts
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`
const describe = (c: Counts) =>
  `${c.products} products, ${c.rows} price rows, ${c.days} days, ${c.firstDay} to ${c.lastDay}` +
  Object.entries(c.beside ?? {}).map(([table, n]) => `, ${n} ${table}`).join('')

// How the state's own files are laid out, next to what was taken from them, to check the one against the other
function lookAtStateSales(db: DatabaseSync): void {
  for (const f of db.prepare('SELECT url, bytes FROM state_file ORDER BY url').all() as { url: string; bytes: Uint8Array }[]) {
    console.log(`${f.url}: ${mb(f.bytes.length)}`)
    for (const s of readXlsx(Buffer.from(f.bytes))) {
      const rows = s.rows.filter((r) => r.some(Boolean)).map((r) => r.join(' | '))
      console.log(`  [${s.name}] ${rows.length} rows: ${[...rows.slice(0, 5), '...', ...rows.slice(-2)].join(' // ').slice(0, 900)}`)
    }
  }
  const totals = db.prepare("SELECT fiscalYear AS y, licence || ' ' || figure AS f, COUNT(*) AS n, SUM(amount) AS sum FROM county_sales GROUP BY y, f ORDER BY y, f")
  for (const t of totals.all() as { y: number; f: string; n: number; sum: number }[]) console.log(`  ${t.y} ${t.f}: ${t.n} counties, ${Math.round(t.sum)}`)
}

// Reads only: what is in the price file, in the older backups beside it and in the Drive folder.
function look(dbPath: string, to: string): void {
  for (const f of [dbPath, `${dbPath}-wal`]) console.log(`${f}: ${existsSync(f) ? mb(statSync(f).size) : 'not there'}`)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    console.log(describe(countHistory(db)))
    const months = db.prepare(
      'SELECT substr(observedAt, 1, 7) AS m, COUNT(DISTINCT substr(observedAt, 1, 10)) AS d, COUNT(*) AS n, COUNT(DISTINCT dispensaryId) AS s FROM observation GROUP BY m ORDER BY m',
    ).all() as { m: string; d: number; n: number; s: number }[]
    for (const m of months) console.log(`  ${m.m}: ${m.d} days, ${m.n} rows, ${m.s} stores`)
    // The newest line of each thing kept beside the prices
    for (const t of BESIDE.filter((b) => b in (countHistory(db).beside ?? {}))) {
      const by = { store_reading: 'readAt', deal_reading: 'readAt', gas_price_week: 'weekOf', county_sales: 'fiscalYear' }[t]
      const r = db.prepare(`SELECT MIN(${by}) AS first FROM ${t}`).get() as { first: string }
      console.log(`${t}, from ${r.first}: ${JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY ${by} DESC LIMIT 1`).get())}`)
    }
    const thc = columnsOf(db, 'main', 'observation').includes('potency_json') && db.prepare(
      `SELECT COUNT(*) AS n, COUNT(potency_json) AS kept, SUM(potency_json <> '{}') AS given, MAX(CASE WHEN potency_json <> '{}' THEN product_key || ' ' || observedAt || ' ' || potency_json END) AS example
       FROM observation WHERE observedAt >= (SELECT substr(MAX(observedAt), 1, 10) FROM observation)`,
    ).get() as { n: number; kept: number; given: number | null; example: string | null }
    if (!thc) console.log('THC by day: not yet, it starts with the next price run')
    else console.log(`THC on the newest day: kept for ${thc.kept} of ${thc.n} price rows, ${thc.given ?? 0} with a figure, like ${thc.example}`)
    if ('county_sales' in (countHistory(db).beside ?? {})) lookAtStateSales(db)
  } finally {
    db.close()
  }
  const old = path.join(path.dirname(dbPath), 'backups')
  console.log(`${old}: ${existsSync(old) ? '' : 'not there'}`)
  if (existsSync(old)) {
    for (const f of readdirSync(old)) {
      const s = statSync(path.join(old, f))
      console.log(`  ${f}: ${mb(s.size)}, ${s.mtime.toISOString()}`)
    }
  }
  console.log(`${path.dirname(to)}: ${existsSync(path.dirname(to)) ? 'there' : 'NOT there'}`)
  for (const c of readList(to)) console.log(`  ${c.file}: ${mb(c.bytes)}, ${describe(c)}`)
}

async function main(argv: string[]): Promise<void> {
  const arg = (name: string) => {
    const v = argv[argv.indexOf(name) + 1]
    if (!argv.includes(name) || !v) throw new Error(`${name} is missing`)
    return v
  }
  if (argv.includes('--restore')) {
    console.log(`unpacked and checked: ${describe(await restoreCopy(arg('--restore'), arg('--as')))}`)
  } else if (argv.includes('--look')) {
    look(arg('--db'), arg('--to'))
  } else {
    const r = await copyPrices({ db: arg('--db'), to: arg('--to'), work: arg('--work') })
    console.log(r.copy ? `copied: ${r.copy.file}, ${mb(r.copy.bytes)} (${mb(r.copy.unpackedBytes)} unpacked), ${describe(r.copy)}` : 'nothing new since the last copy')
    if (r.removed.length) console.log(`older copies removed: ${r.removed.join(', ')}`)
    console.log(`copies in the folder: ${r.copies.length}, together ${mb(r.copies.reduce((n, c) => n + c.bytes, 0))}`)
  }
}

const entry = process.argv[1]
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  })
}
