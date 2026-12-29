import { inflateRawSync } from 'node:zlib'
import * as cheerio from 'cheerio'

// Reads the cells of an Excel file (.xlsx), as text (ADR-148). An .xlsx is a zip of XML files; this knows
// just enough of both for a plain table, so the project needs no spreadsheet package for five small files.

function unzip(buf: Buffer): Map<string, Buffer> {
  // The end record is the last thing in a zip, after at most 64 KB of comment
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw new Error('not an .xlsx file')
  const files = new Map<string, Buffer>()
  let at = buf.readUInt32LE(end + 16)
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10)
    const size = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28)
    const name = buf.toString('utf-8', at + 46, at + 46 + nameLength)
    const local = buf.readUInt32LE(at + 42)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    files.set(name, method === 8 ? inflateRawSync(data) : data)
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return files
}

const columnOf = (ref: string): number => [...ref.replace(/\d/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

export interface Sheet {
  name: string
  rows: string[][] // empty cells are ''
}

export function readXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf)
  const xml = (name: string) => cheerio.load(files.get(name)?.toString('utf-8') ?? '', { xml: true })
  const $strings = xml('xl/sharedStrings.xml')
  // phonetic hints (rPh) are not part of the text
  const strings = $strings('si').toArray().map((si) => $strings(si).find('t').not('rPh t').text())
  const $links = xml('xl/_rels/workbook.xml.rels')
  const target = new Map($links('Relationship').toArray().map((r) => [$links(r).attr('Id'), $links(r).attr('Target') ?? '']))
  const $book = xml('xl/workbook.xml')
  return $book('sheet').toArray().map((s) => {
    const file = (target.get($book(s).attr('r:id')) ?? '').replace(/^\/?(xl\/)?/, 'xl/')
    const $ = xml(file)
    const rows = $('sheetData > row').toArray().map((row) => {
      const cells: string[] = []
      for (const c of $(row).children('c').toArray()) {
        const type = $(c).attr('t')
        const value = $(c).children('v').text()
        const text = type === 's' ? strings[Number(value)] : type === 'inlineStr' ? $(c).find('t').text() : value
        cells[columnOf($(c).attr('r') ?? 'A')] = (text ?? '').replace(/\s+/g, ' ').trim()
      }
      return Array.from(cells, (x) => x ?? '')
    })
    return { name: $book(s).attr('name') ?? '', rows }
  })
}
