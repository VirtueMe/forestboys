/**
 * Reading the cell values of an .xlsx file, without a dependency: a zip of XML files, of which only the
 * workbook, its shared strings and its sheets are needed (scripts/bundles/balder-day.ts).
 *
 * Every value is the text the file stores. A date is its serial number (`excelDate`), and a formula is the
 * value it had when the file was saved.
 */

import { inflateRawSync } from 'node:zlib'

/** The files of a zip archive, by name, read from its central directory. */
export function unzip(zip: Buffer): Map<string, () => Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('not a zip file')
  const files = new Map<string, () => Buffer>()
  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10)
    const size   = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const local  = zip.readUInt32LE(at + 42)
    const name   = zip.toString('utf8', at + 46, at + 46 + nameLength)
    files.set(name, () => {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data  = zip.subarray(start, start + size)
      return method === 0 ? data : inflateRawSync(data)
    })
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return files
}

const unescapeXml = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'"
  : String.fromCodePoint(e.startsWith('#x') ? parseInt(e.slice(2), 16) : Number(e.slice(1))))

/** The text of every `<t>` in a piece of XML: a string split into formatting runs is one string. */
const textIn = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => unescapeXml(m[1])).join('')

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

/** `A` is 0, `Z` 25, `AA` 26. */
const columnOf = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

/** The rows of one sheet's XML: a list of cells by column, empty where there is none. */
export function sheetRows(xml: string, shared: string[]): string[][] {
  return [...xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, row = '']) => {
    const cells: string[] = []
    for (const [, tag, body = ''] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(tag, 'r')
      if (!ref) throw new Error('a cell without a reference')
      const type = attr(tag, 't')
      const v = /<v>([^<]*)<\/v>/.exec(body)?.[1]
      const value = type === 'inlineStr' ? textIn(body) : v === undefined ? '' : type === 's' ? shared[Number(v)] ?? '' : unescapeXml(v)
      const column = columnOf(ref)
      while (cells.length < column) cells.push('')
      cells[column] = value
    }
    return cells
  })
}

/** The named sheet of an .xlsx file. Throws when it has no sheet of that name. */
export function readSheet(file: Buffer, sheet: string): string[][] {
  const zip = unzip(file)
  const text = (name: string) => zip.get(name)?.().toString('utf8') ?? ''
  const tag = [...text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)].map(m => m[0]).find(t => unescapeXml(attr(t, 'name') ?? '') === sheet)
  if (!tag) throw new Error(`the spreadsheet has no sheet «${sheet}»`)
  const rel = [...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]).find(t => attr(t, 'Id') === attr(tag, 'r:id'))
  const target = attr(rel ?? '', 'Target')?.replace(/^\/?(xl\/)?/, '')
  if (!target) throw new Error(`sheet «${sheet}» has no file`)
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textIn(m[1]))
  return sheetRows(text(`xl/${target}`), shared)
}

/** An Excel date serial as `YYYY-MM-DD`, or null when the cell is no date. */
export function excelDate(value: string): string | null {
  if (!/^\d+(\.\d+)?$/.test(value)) return null
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(value)) * 86_400_000).toISOString().slice(0, 10)
}
