import { describe, expect, it } from 'vitest'
import {
  KINDS, classifyDescription, descriptionId, graphValue, hasText, importedBlocks, sanityValue, stampsFor, type GraphDescription,
} from './description-sync.ts'
import { sha, type Doc } from './person-sync.ts'
import { stableJson } from './sanity-sha.ts'

const transport = KINDS.transport

const block = (text: string) => ({ _key: 'b1', _type: 'block', markDefs: [], children: [{ _key: 's1', _type: 'span', marks: [], text }] })
const doc = (description: unknown, over: Record<string, unknown> = {}): Doc =>
  ({ _id: 't1', _updatedAt: '2026-10-05T10:00:00Z', description, ...over })

const graph = (over: Partial<GraphDescription> = {}): GraphDescription =>
  ({ sanityId: 't1', slug: 'nona-rhea', stamp: undefined, contents: [], ...over })
const stored = (blocks: unknown) => JSON.stringify(blocks)
const stampOf = (d: Doc) => sha(sanityValue(d))

describe('hasText', () => {
  it('needs a non-blank span', () => {
    expect(hasText([block('Transferred in Dec 44')])).toBe(true)
    expect(hasText([block('   ')])).toBe(false)
    expect(hasText([])).toBe(false)
    expect(hasText(undefined)).toBe(false)
    expect(hasText('text')).toBe(false)
  })
})

describe('what is compared and stamped', () => {
  it('is empty when Sanity has no text', () => {
    expect(sanityValue(doc(undefined))).toBe('')
    expect(sanityValue(doc([block('')]))).toBe('')
    expect(importedBlocks(doc([block('')]))).toBeNull()
  })

  it('makes AIR 27 references links, as for events (#106)', () => {
    const blocks = importedBlocks(doc([block('Se AIR-27-2159-22 p24')]))!
    expect(JSON.stringify(blocks)).toContain('discovery.nationalarchives.gov.uk')
    expect(sanityValue(doc([block('Se AIR-27-2159-22 p24')]))).toBe(stableJson(blocks))
  })

  it('is the same however the graph spells the JSON', () => {
    const d = doc([block('Nona Rhea')])
    const reordered = JSON.stringify(JSON.parse(JSON.stringify(importedBlocks(d))), null, 1)
    expect(graphValue([reordered])).toBe(sanityValue(d))
  })

  it('reads no content, and a description with no text, as empty', () => {
    expect(graphValue([])).toBe('')
    expect(graphValue([stored([block('')])])).toBe('')
  })
})

describe('classifyDescription', () => {
  const d = doc([block('Nona Rhea, ex 446 BG')])
  const text = importedBlocks(d)

  it('imports text that is in Sanity and nowhere in the graph', () => {
    expect(classifyDescription(graph(), d)).toBe('new')
  })

  it('does nothing when neither side has text', () => {
    expect(classifyDescription(graph(), doc(undefined))).toBe('unchanged')
    expect(classifyDescription(graph({ stamp: sha('') }), doc(undefined))).toBe('unchanged')
  })

  it('leaves alone a text the graph holds and has stamped', () => {
    expect(classifyDescription(graph({ stamp: stampOf(d), contents: [stored(text)] }), d)).toBe('unchanged')
    expect(classifyDescription(graph({ contents: [stored(text)] }), d)).toBe('already')
  })

  it('writes Sanity\'s text over one edited or added in the graph, and over a removal', () => {
    const edited = [stored([block('Rettet i grafen')])]
    expect(classifyDescription(graph({ contents: edited }), d)).toBe('clean')
    expect(classifyDescription(graph({ stamp: stampOf(d), contents: edited }), d)).toBe('clean')
    expect(classifyDescription(graph({ stamp: stampOf(d), contents: [] }), d)).toBe('new')
  })

  it('removes a text Sanity does not have', () => {
    expect(classifyDescription(graph({ contents: [stored(text)] }), doc(undefined))).toBe('clean')
  })

  it('compares a text split into sections as a whole (#259)', () => {
    const two = doc([block('Første del'), block('Andre del')])
    const [a, b] = importedBlocks(two) as unknown[]
    expect(classifyDescription(graph({ stamp: stampOf(two), contents: [stored([a]), stored([b])] }), two)).toBe('unchanged')
    expect(classifyDescription(graph({ stamp: stampOf(two), contents: [stored([a])] }), two)).toBe('clean')
  })

  it('reads a photo link the copy rewrote as Sanity\'s own, so it is not written again (#413)', () => {
    const at = (href: string) => [{ ...block('bilde'), markDefs: [{ _key: 'l', _type: 'link', href }] }]
    const id = 'a'.repeat(40)
    const s = doc(at(`https://cdn.sanity.io/images/7r6kqtqy/production/${id}-10x10.png`))
    expect(classifyDescription(graph({ stamp: stampOf(s), contents: [stored(at(`/images/${id}?w=900`))] }), s)).toBe('unchanged')
  })
})

describe('the types it covers', () => {
  it.each(['transport', 'station', 'location'])('%s: the graph label, the Sanity type and the id the editor uses', key => {
    const kind = KINDS[key]
    expect(kind.key).toBe(key)
    expect(kind.sanityType).toBe(key)
    expect(kind.label).toBe(key[0].toUpperCase() + key.slice(1))
    expect(descriptionId(kind, 'x')).toBe(`desc:${key}:x:1`)
    expect(stampsFor(kind, doc([block('x')])).description_sourceRef).toBe(`sanity-migration:${key}:t1:description`)
  })
})

describe('stamps and ids', () => {
  it('records the hash, where it came from and when, as the person import does', () => {
    const d = doc([block('Nona Rhea')])
    expect(stampsFor(transport, d)).toEqual({
      description_sha: sha(sanityValue(d)),
      description_sourceRef: 'sanity-migration:transport:t1:description',
      description_state: 'candidate',
      description_sanityUpdatedAt: '2026-10-05T10:00:00Z',
    })
  })

  it('names the order-1 description as the editor does', () => {
    expect(descriptionId(transport, 'nona-rhea')).toBe('desc:transport:nona-rhea:1')
  })
})

describe('the tables are marked on the way in (#260)', () => {
  const table = { _key: 't', _type: 'block', style: 'normal', markDefs: [], children: [{ _key: 's', _type: 'span', marks: [], text: '1.\tOne' }] }

  it('marks a tab block in what a sync takes in, and leaves the rest', () => {
    const got = importedBlocks(doc([block('Prose.'), table])) as { style?: string }[]
    expect(got.map(b => b.style)).toEqual([undefined, 'preformatted'])
  })

  it('reads a graph already migrated as the import, not as an edit', () => {
    const d = doc([table])
    const migrated = JSON.stringify([{ ...table, style: 'preformatted' }])
    expect(graphValue([migrated])).toBe(sanityValue(d))
    expect(classifyDescription({ sanityId: 'x', slug: 's', stamp: stampOf(doc([block('old')])), contents: [migrated] }, d)).toBe('already')
  })
})

describe('outlines (#301)', () => {
  const outline = KINDS.outline

  it('keeps the id the import gave a Description, and takes the blocks as they are', () => {
    expect(descriptionId(outline, 'olga')).toBe('desc:Outline:olga:1')
    const ref = block('Se AIR-27-2159-22 p24')
    expect(sanityValue(doc([ref]), outline)).toBe(stableJson(importedBlocks(doc([ref]), outline)))
    expect(stableJson(importedBlocks(doc([ref]), outline))).not.toBe(stableJson(importedBlocks(doc([ref]))))
  })

  it('leaves the Linge members outline alone', () => {
    expect(outline.skip?.has('917b8cb9-6a12-4a96-91eb-8444691d6797')).toBe(true)
  })
})

// Containers (#308, #314): a description an editor gave a box or a table is not empty, and a sync never takes it for empty.
describe('a description with a container', () => {
  const cell = (key: string, text: string) => ({ _type: 'cell', _key: key, content: [{ ...block(text), _key: `${key}b` }] })
  const table = (text: string) => ({ _type: 'table', _key: 'tab', rows: [{ _type: 'row', _key: 'row', cells: [cell('c1', text), cell('c2', '')] }] })
  const box = (text: string) => ({ _type: 'infoBox', _key: 'box', content: [{ ...block(text), _key: 'inbox' }] })
  const onlyTable = stored([table('Mannskap')])

  it('has text when a box or a table cell holds some, and none when they hold none', () => {
    expect(hasText([table('Mannskap')])).toBe(true)
    expect(hasText([box('Merk dette')])).toBe(true)
    expect(hasText([table('  ')])).toBe(false)
    expect(hasText([{ _type: 'infoBox', _key: 'x', content: [] }])).toBe(false)
  })

  it('is not empty for the graph side', () => {
    expect(graphValue([onlyTable])).toBe(stableJson([table('Mannskap')]))
  })

  it('is written over by Sanity\'s text like any other', () => {
    expect(classifyDescription(graph({ contents: [onlyTable] }), doc([block('Nona Rhea')]), transport)).toBe('clean')
    expect(classifyDescription(graph({ contents: [onlyTable] }), doc(undefined), transport)).toBe('clean')
  })
})
