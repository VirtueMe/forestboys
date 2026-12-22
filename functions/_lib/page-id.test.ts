/** Every page is created with a permanent id (#545). This scan finds a create that forgets it. */
import { describe, expect, it } from 'vitest'
import { PAGE_LABELS } from './page-id.ts'
import { KIND_LABELS } from './duplicate.ts'

declare global { interface ImportMeta { glob<T>(pattern: string[], options: { query: string; import: string; eager: true }): Record<string, T> } }
const SOURCES = import.meta.glob<string>(['/functions/**/*.ts', '/scripts/**/*.ts', '!/**/*.test.ts', '!/**/node_modules/**'], { query: '?raw', import: 'default', eager: true })

// A node created with a page label, or with a label that is filled in (`${label}`). MERGE is not looked for: the one
// that makes pages (import-outlines.ts) is named below. It reads the line and the next one, so a create of any other
// shape needs the test widened.
const CREATES = new RegExp(`CREATE \\(([A-Za-z0-9_]*):(\\\\?\`\\$\\{[^}]+\\}\\\\?\`|(${PAGE_LABELS.join('|')})\\b)`)

describe('page ids', () => {
  it('the labels are those of the kinds that have a page', () => {
    expect([...PAGE_LABELS].sort()).toEqual(Object.values(KIND_LABELS).flat().sort())
  })

  it('every create of a page sets an id', () => {
    const creates = Object.entries(SOURCES).flatMap(([path, text]) => {
      const lines = text.split('\n')
      return lines.flatMap((line, i) => {
        const node = CREATES.exec(line)?.[1]
        return node !== undefined ? [{ at: `${path}:${i + 1}`, node, near: lines.slice(i, i + 2).join('\n') }] : []
      })
    })
    expect(creates.length).toBeGreaterThanOrEqual(9)
    // The id has to be set on the node the line creates: another node's id beside it does not count.
    // A node with no variable cannot be given one in the next clause: it is reported.
    const setsId = (c: { node: string; near: string }) => c.node !== '' && new RegExp(`\\b${c.node}\\.id = (coalesce\\([a-z]+\\.id, )?randomUUID\\(\\)`).test(c.near)
    expect(creates.filter(c => !setsId(c)).map(c => c.at)).toEqual([])
    expect(SOURCES['/scripts/sync/import-outlines.ts']).toContain('coalesce(o.id, randomUUID())')
  })
})
