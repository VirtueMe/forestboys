import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { excelDate, readSheet, sheetRows } from './xlsx.ts'

/** A zip with the given files, deflated. Checksums are left zero: the reader does not look at them. */
function zipOf(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = []
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content))
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(at, 42)
    locals.push(local, Buffer.from(name), data)
    central.push(entry, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...locals, ...central, end])
}

describe('xlsx', () => {
  it('reads shared strings, inline strings and numbers into their columns', () => {
    const xml = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>16181</v></c><c r="D1" s="2"/><c r="AA1" t="inlineStr"><is><t>a &amp; b</t></is></c></row><row r="2"/>'
    const [first, second] = sheetRows(xml, ['Navn'])
    expect(first[0]).toBe('Navn')
    expect(first[1]).toBe('')
    expect(first[2]).toBe('16181')
    expect(first[26]).toBe('a & b')
    expect(second).toEqual([])
  })

  it('finds a sheet by name through the workbook', () => {
    const file = zipOf({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Other" sheetId="1" r:id="rId1"/><sheet name="List" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><r><t>Ola </t></r><r><t xml:space="preserve">Prøve</t></r></si></sst>',
      'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>',
    })
    expect(readSheet(file, 'List')).toEqual([['Ola Prøve']])
    expect(() => readSheet(file, 'Missing')).toThrow('Missing')
  })

  it('turns a date serial into a date, and nothing else', () => {
    expect(excelDate('16181')).toBe('1944-04-19')
    expect(excelDate('16181.75')).toBe('1944-04-19')
    expect(excelDate('-')).toBeNull()
    expect(excelDate('')).toBeNull()
  })
})
