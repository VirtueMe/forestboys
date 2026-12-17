import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./useNeo4j.ts', () => ({ readQuery: vi.fn() }))

import { readQuery } from './useNeo4j.ts'
import { QUERIES } from '../../functions/_queries/registry.ts'
import { useOutlineData } from './useOutlineData.ts'

type Row = Record<string, unknown>

/** A pretend graph: it answers each named query of the loader by its name, and keeps what was asked. */
function graph(opts: { links?: Row[]; images?: Row[] } = {}) {
  const asked: { name: string; params: unknown }[] = []
  vi.mocked(readQuery).mockImplementation((name: string, params?: unknown) => {
    asked.push({ name, params })
    if (name === 'outline.bySlug') return Promise.resolve([{ slug: 'olga', canonicalName: 'OLGA', sanityRev: null }])
    if (name === 'outline.references') return Promise.resolve(opts.links ?? [])
    if (name === 'outline.gallery') return Promise.resolve(opts.images ?? [])
    return Promise.resolve([])
  })
  return asked
}

const link = (id: string, over: Row = {}) => ({ id, title: `Lenke ${id}`, url: `https://example.org/${id}`, type: 'web', domain: 'example.org', nbBacked: false, ...over })

describe('useOutlineData: the gallery and the links of an outline (#321)', () => {
  beforeEach(() => { vi.mocked(readQuery).mockReset() })

  it('loads the sources the outline is referenced in as its links, as they come', async () => {
    graph({ links: [link('a', { nbBacked: true, domain: 'nb.no' }), link('b')] })
    const { externalRefs, loadOutline } = useOutlineData()
    await loadOutline('olga')
    expect(externalRefs.value.map(r => r.id)).toEqual(['a', 'b'])
    expect(externalRefs.value[0]).toMatchObject({ title: 'Lenke a', url: 'https://example.org/a', nbBacked: true, domain: 'nb.no' })
  })

  it('loads the images as slides with their captions, in the order of the graph, and each image once', async () => {
    graph({ images: [
      { url: 'https://cdn.sanity.io/images/x/1.jpg', caption: 'Første' },
      { url: 'https://cdn.sanity.io/images/x/2.jpg', caption: null },
      { url: 'https://cdn.sanity.io/images/x/1.jpg', caption: 'Igjen' },
      { url: '', caption: 'Uten adresse' },
    ] })
    const { galleryImages, loadOutline } = useOutlineData()
    await loadOutline('olga')
    expect(galleryImages.value).toEqual([
      { url: 'https://cdn.sanity.io/images/x/1.jpg', caption: 'Første' },
      { url: 'https://cdn.sanity.io/images/x/2.jpg', caption: null },
    ])
  })

  it('asks for the links and the images of this outline by name, and the gallery is in the order of `order` on the edge', async () => {
    const asked = graph()
    await useOutlineData().loadOutline('olga')
    const links  = asked.find(a => a.name === 'outline.references')!
    const images = asked.find(a => a.name === 'outline.gallery')!
    expect(links.params).toEqual({ slug: 'olga' })
    expect(images.params).toEqual({ slug: 'olga' })
    expect(QUERIES.get('outline.references')!.cypher).toContain('(o:Outline {slug: $slug})')
    expect(QUERIES.get('outline.gallery')!.cypher).toContain('ORDER BY coalesce(h.order')
  })

  it('has neither when the outline has none, so the page shows no empty section', async () => {
    graph()
    const { externalRefs, galleryImages, loadOutline } = useOutlineData()
    await loadOutline('olga')
    expect(externalRefs.value).toEqual([])
    expect(galleryImages.value).toEqual([])
  })

  it('forgets them when the page moves on, and has none for a new outline', async () => {
    graph({ links: [link('a')], images: [{ url: 'https://cdn.sanity.io/images/x/1.jpg', caption: null }] })
    const { externalRefs, galleryImages, loadOutline, resetOutline } = useOutlineData()
    await loadOutline('olga')
    expect(externalRefs.value).toHaveLength(1)
    resetOutline()
    expect(externalRefs.value).toEqual([])
    expect(galleryImages.value).toEqual([])
    await loadOutline('new')
    expect(externalRefs.value).toEqual([])
  })
})
