import { describe, expect, it } from 'vitest'
import { buildIndex, checkLinks, linkSlugs, linkTargets, problems, removeLink, rewriteLink } from './linkCheck.ts'

const INDEX = buildIndex([
  { label: 'Operation', slug: 'sub004' },
  { label: 'Incident', slug: 'crash-at-x' },
  { label: 'Operation', slug: 'mtb-x37' },
  { label: 'Operation', slug: 'boac-2' },
  { label: 'Operation', slug: 'boac-02' },
  { label: 'Operation', slug: 'new-name' },
  { label: 'Operation', slug: 'old-name', target: 'new-name' },   // renamed
  { label: 'Person', slug: 'john-rognes' },
  { label: 'Location', slug: 'lamholmen' },
  { label: 'Outline', slug: 'usaaf' },
])

/** One block with one link mark over `text`. */
const link = (href: string | undefined, text = 'her') => [{
  _key: 'b1', _type: 'block',
  markDefs: [{ _key: 'm1', _type: 'link', ...(href === undefined ? {} : { href }) }],
  children: [{ _key: 's1', _type: 'span', text: 'Se ' }, { _key: 's2', _type: 'span', text, marks: ['m1'] }],
}]

const person = (slug: string) => [{
  _key: 'b1', _type: 'block',
  markDefs: [{ _key: 'p1', _type: 'person', slug, name: 'N' }],
  children: [{ _key: 's1', _type: 'span', text: 'Rognes', marks: ['p1'] }],
}]

const verdict = (href: string | undefined) => checkLinks(link(href), INDEX)[0]

describe('checkLinks', () => {
  it('passes a bare slug that is an event', () => {
    expect(verdict('sub004')).toMatchObject({ verdict: 'ok', text: 'her', stored: 'sub004' })
  })

  it('treats an incident as an event page', () => {
    expect(verdict('crash-at-x').verdict).toBe('ok')
  })

  it('passes a ../kind/slug path whose target exists', () => {
    expect(verdict('../outlines/usaaf').verdict).toBe('ok')
    expect(verdict('../locations/lamholmen').verdict).toBe('ok')
  })

  it('ignores spaces around the target', () => {
    expect(verdict(' sub004 ').verdict).toBe('ok')
  })

  it('suggests the real page when the spelling differs', () => {
    expect(verdict('SUB004')).toMatchObject({ verdict: 'fixable', suggestion: { path: '/events/sub004' } })
    expect(verdict('mtb-x037')).toMatchObject({ verdict: 'fixable', suggestion: { path: '/events/mtb-x37' } })
  })

  it('suggests the real kind when a bare slug is a person', () => {
    expect(verdict('john-rognes')).toMatchObject({ verdict: 'fixable', suggestion: { path: '/person/john-rognes', label: 'Person' } })
  })

  it('suggests the real kind when a ../ path names the wrong one', () => {
    expect(verdict('../people/lamholmen')).toMatchObject({ verdict: 'fixable', suggestion: { path: '/map/lamholmen' } })
  })

  it('suggests the new slug when the target was renamed', () => {
    expect(verdict('old-name')).toMatchObject({ verdict: 'fixable', suggestion: { path: '/events/new-name', slug: 'new-name' } })
  })

  it('is ambiguous when two pages fit equally well', () => {
    const f = verdict('boac-002')
    expect(f.verdict).toBe('ambiguous')
    expect(f.candidates?.map(c => c.slug).sort()).toEqual(['boac-02', 'boac-2'])
  })

  it('is broken when no page fits', () => {
    expect(verdict('soe-station-thrush').verdict).toBe('broken')
    expect(verdict('../outlines/nothing').verdict).toBe('broken')
  })

  it('is empty when the link has no target', () => {
    expect(verdict(undefined).verdict).toBe('empty')
    expect(verdict('  ').verdict).toBe('empty')
  })

  it('does not report external or mail links', () => {
    expect(verdict('https://example.com/x')).toBeUndefined()
    expect(verdict('mailto:a@b.no')).toBeUndefined()
  })

  it('checks /kind/slug paths and leaves other paths alone', () => {
    expect(verdict('/person/john-rognes').verdict).toBe('ok')
    expect(verdict('/person/nobody').verdict).toBe('broken')
    expect(verdict('/about')).toBeUndefined()
  })

  it('checks person marks against people only', () => {
    expect(checkLinks(person('john-rognes'), INDEX)[0].verdict).toBe('ok')
    expect(checkLinks(person('sub004'), INDEX)[0]).toMatchObject({ verdict: 'fixable', source: 'person' })
    expect(checkLinks(person('nobody'), INDEX)[0].verdict).toBe('broken')
  })

  it('reads the JSON string a Description stores', () => {
    expect(checkLinks(JSON.stringify(link('nothing-here')), INDEX)[0].verdict).toBe('broken')
    expect(checkLinks('not json', INDEX)).toEqual([])
    expect(checkLinks(null, INDEX)).toEqual([])
  })

  it('skips a mark no text uses', () => {
    const blocks = link('nothing-here', '')
    expect(checkLinks(blocks, INDEX)).toEqual([])
  })

  describe('words that carry two links', () => {
    const doubled = (a: string | undefined, b: string | undefined, spans = [['a', 'b']]) => [{
      _type: 'block', _key: 'b1',
      markDefs: [{ _type: 'link', _key: 'a', href: a }, { _type: 'link', _key: 'b', href: b }],
      children: spans.map((marks, i) => ({ _type: 'span', _key: `s${i}`, text: 'Side 4', marks })),
    }]
    const found = (blocks: unknown) => checkLinks(blocks, INDEX).map(f => [f.verdict, f.targets])

    it('is one finding with both targets, in the order of the marks', () => {
      expect(found(doubled('https://example.org/1', 'https://example.org/2')))
        .toEqual([['double', ['https://example.org/1', 'https://example.org/2']]])
    })

    it('replaces the empty finding of an empty link under a working one', () => {
      expect(found(doubled(undefined, 'https://example.org/4'))).toEqual([['double', ['', 'https://example.org/4']]])
    })

    it('replaces the suggested fix, which may name the wrong one of the two', () => {
      expect(found(doubled('SUB004', 'https://example.org/4'))).toEqual([['double', ['SUB004', 'https://example.org/4']]])
    })

    it('still says that one of them leads nowhere', () => {
      expect(found(doubled('gone', 'https://example.org/4')).map(f => f[0])).toEqual(['broken', 'double'])
    })

    it('is nothing when both say the same, or are on different words', () => {
      expect(found(doubled('https://example.org/4', 'https://example.org/4'))).toEqual([])
      expect(found(doubled('https://example.org/1', 'https://example.org/2', [['a'], ['b']]))).toEqual([])
    })
  })

  it('problems() keeps everything that is not ok', () => {
    const both = [...link('sub004'), { ...link('gone')[0], _key: 'b2' }]
    expect(checkLinks(both, INDEX)).toHaveLength(2)
    expect(problems(checkLinks(both, INDEX)).map(f => f.stored)).toEqual(['gone'])
  })
})

describe('linkSlugs', () => {
  it('lists the slugs to look up, for links and person marks', () => {
    expect(linkSlugs(link('../people/john-rognes'))).toEqual(['john-rognes'])
    expect(linkSlugs(link(' sub004 '))).toEqual([' sub004 '.trim()])
    expect(linkSlugs(person('john-rognes'))).toEqual(['john-rognes'])
  })

  it('has nothing to look up for external, empty or unknown targets', () => {
    expect(linkSlugs(link('https://example.com'))).toEqual([])
    expect(linkSlugs(link(undefined))).toEqual([])
    expect(linkSlugs(link('/about'))).toEqual([])
    expect(linkSlugs('not json')).toEqual([])
  })
})

describe('removeLink', () => {
  const block = {
    _type: 'block', _key: 'b1',
    markDefs: [{ _type: 'link', _key: 'a', href: 'old' }, { _type: 'link', _key: 'b', href: 'new' }],
    children: [{ _type: 'span', _key: 's', text: 'Side 4', marks: ['strong', 'a', 'b'] }],
  }
  const content = JSON.stringify([block])
  const on = { blockKey: 'b1', markKey: 'a', target: 'old', markKeys: ['a', 'b'] }

  it('takes away one link and leaves the words, the other link and the other marks', () => {
    const [out] = JSON.parse(removeLink(content, on))
    expect(out.markDefs).toEqual([{ _type: 'link', _key: 'b', href: 'new' }])
    expect(out.children[0]).toMatchObject({ text: 'Side 4', marks: ['strong', 'b'] })
  })

  it('leaves the link on words that do not carry the other one', () => {
    const wider = JSON.stringify([{ ...block, children: [...block.children, { _type: 'span', _key: 't', text: ' and more', marks: ['a'] }] }])
    const [out] = JSON.parse(removeLink(wider, on))
    expect(out.children.map((c: { marks: string[] }) => c.marks)).toEqual([['strong', 'b'], ['a']])
    expect(out.markDefs).toHaveLength(2)
  })

  it('returns content it cannot change as it is, a link with another address now included', () => {
    expect(removeLink(content, { ...on, target: 'something else' })).toBe(content)
    expect(removeLink(content, { ...on, markKey: 'gone' })).toBe(content)
    expect(removeLink(content, { ...on, blockKey: 'other' })).toBe(content)
    expect(removeLink('not json', on)).toBe('not json')
  })
})

describe('rewriteLink', () => {
  const to = { path: '/events/sub004', label: 'Operation', slug: 'sub004' }

  it('points the link at the page it should name', () => {
    const out = rewriteLink(JSON.stringify(link('SUB004')), { source: 'link', stored: 'SUB004' }, to)
    expect(checkLinks(out, INDEX)[0].verdict).toBe('ok')
    expect(JSON.parse(out)[0].markDefs[0].href).toBe('/events/sub004')
  })

  it('finds the link through spaces around the stored target', () => {
    const out = rewriteLink(JSON.stringify(link('SUB004 ')), { source: 'link', stored: 'SUB004 ' }, to)
    expect(JSON.parse(out)[0].markDefs[0].href).toBe('/events/sub004')
  })

  it('leaves other links alone', () => {
    const blocks = JSON.stringify([...link('SUB004'), { ...link('gone')[0], _key: 'b2' }])
    const out = JSON.parse(rewriteLink(blocks, { source: 'link', stored: 'SUB004' }, to))
    expect(out[0].markDefs[0].href).toBe('/events/sub004')
    expect(out[1].markDefs[0].href).toBe('gone')
  })

  it('turns a person mark into a plain link when the page is another kind', () => {
    const out = JSON.parse(rewriteLink(JSON.stringify(person('sub004')), { source: 'person', stored: 'sub004' }, to))
    expect(out[0].markDefs[0]).toEqual({ _key: 'p1', _type: 'link', href: '/events/sub004' })
  })

  it('keeps a person mark a person mark when the page is a person', () => {
    const p = { path: '/person/john-rognes', label: 'Person', slug: 'john-rognes' }
    const out = JSON.parse(rewriteLink(JSON.stringify(person('John-Rognes')), { source: 'person', stored: 'John-Rognes' }, p))
    expect(out[0].markDefs[0]).toMatchObject({ _type: 'person', slug: 'john-rognes' })
  })

  it('returns content that is not JSON as it is', () => {
    expect(rewriteLink('nope', { source: 'link', stored: 'x' }, to)).toBe('nope')
  })
})

// Containers (#308, #314): a link in a box or a table cell is a link of the description.
describe('links inside containers', () => {
  const linked = (key: string, href: string, text = 'her') => ({
    _key: key, _type: 'block',
    markDefs: [{ _key: `m-${key}`, _type: 'link', href }],
    children: [{ _key: `${key}s`, _type: 'span', text, marks: [`m-${key}`] }],
  })
  const box = (...content: unknown[]) => ({ _type: 'infoBox', _key: 'box', content })
  const cell = (key: string, ...content: unknown[]) => ({ _type: 'cell', _key: key, content })
  const grid = (...cells: unknown[]) => ({ _type: 'table', _key: 'tab', rows: [{ _type: 'row', _key: 'row', cells }] })
  const nested = () => [linked('top', 'sub004'), box(linked('inbox', 'gone')), grid(cell('c1', linked('incell', 'SUB004')), cell('c2', linked('other', 'john-rognes')))]

  it('judges a link in a box and in a cell, naming its block', () => {
    const out = checkLinks(nested(), INDEX).map(f => `${f.blockKey}:${f.verdict}`)
    expect(out).toEqual(['top:ok', 'inbox:broken', 'incell:fixable', 'other:fixable'])
  })

  it('lists the slugs to look up, including the ones inside containers', () => {
    expect(linkSlugs(nested()).sort()).toEqual(['SUB004', 'gone', 'john-rognes', 'sub004'])
  })

  it('lists the pages a description links to, for a rename, including the ones inside containers', () => {
    const t = linkTargets(JSON.stringify(nested())).map(x => x.slug).sort()
    expect(t).toEqual(['SUB004', 'gone', 'john-rognes', 'sub004'])
  })

  it('rewrites a link in a cell and leaves every other link, and every other block, as it was', () => {
    const to = { path: '/events/sub004', label: 'Operation', slug: 'sub004' }
    const before = nested()
    const out = JSON.parse(rewriteLink(JSON.stringify(before), { source: 'link', stored: 'SUB004' }, to))
    expect(out[2].rows[0].cells[0].content[0].markDefs[0].href).toBe('/events/sub004')
    expect(out[2].rows[0].cells[1].content[0].markDefs[0].href).toBe('john-rognes')
    expect(out[1].content[0].markDefs[0].href).toBe('gone')
    expect(before[2]).toEqual(nested()[2])   // the input is not changed
  })

  it('rewrites a person mark in a box, and a link in a box inside a table inside a box', () => {
    const person = { _key: 'pb', _type: 'block', markDefs: [{ _key: 'p1', _type: 'person', slug: 'sub004', name: 'N' }], children: [{ _key: 'ps', _type: 'span', text: 'R', marks: ['p1'] }] }
    const to = { path: '/events/sub004', label: 'Operation', slug: 'sub004' }
    const out = JSON.parse(rewriteLink(JSON.stringify([box(grid(cell('c', person)))]), { source: 'person', stored: 'sub004' }, to))
    expect(out[0].content[0].rows[0].cells[0].content[0].markDefs[0]).toEqual({ _key: 'p1', _type: 'link', href: '/events/sub004' })
  })

  it('returns the content as the same string when no link matches', () => {
    const content = JSON.stringify(nested())
    const to = { path: '/events/x', label: 'Operation', slug: 'x' }
    expect(rewriteLink(content, { source: 'link', stored: 'nothing-like-this' }, to)).toBe(content)
  })
})
