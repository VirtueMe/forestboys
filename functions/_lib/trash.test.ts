import { describe, expect, it } from 'vitest'
import { buildGathered, listTrash } from './trash.ts'
import { memoryR2 } from './memory-r2.ts'
import { fromMetadata, stampOf, stampToIso, summaryOf, toMetadata, trashKey, TRASH_KEY_RE } from '../../src/utils/trash.ts'

const person = { eid: 'p', labels: ['Person'], props: { slug: 'berit', canonicalName: 'Berit', sanityId: 's1' } }
const desc   = { eid: 'd', labels: ['Description'], props: { id: 'desc:person:berit:1', order: 1, content: '[]' } }
const name   = { eid: 'n', labels: ['Name'], props: { value: 'Bea' } }
const end = (eid: string, labels: string[], key: Record<string, string>) => ({ eid, labels, ...key })

describe('buildGathered', () => {
  const g = buildGathered('Person', 'berit', [desc, name, person], [
    { type: 'HAS_CONTENT', props: { order: 1 }, a: end('p', ['Person'], { slug: 'berit' }), b: end('d', ['Description'], { id: 'desc:person:berit:1' }) },
    { type: 'HAS_NAME',    props: {},             a: end('p', ['Person'], { slug: 'berit' }), b: end('n', ['Name'], {}) },
    { type: 'MEMBER_OF',   props: { role: 'x' },  a: end('p', ['Person'], { slug: 'berit' }), b: end('u', ['Unit'], { slug: 'ax' }) },
    { type: 'CITES',       props: { inline: true }, a: end('d', ['Description'], { id: 'desc:person:berit:1' }), b: end('s', ['Source'], { id: 'src-1' }) },
  ])

  it('puts the entity first and keys each node', () => {
    expect(g.nodes[0].ref).toEqual({ labels: ['Person'], prop: 'slug', value: 'berit' })
    expect(g.nodes.find(n => n.labels[0] === 'Description')!.ref).toMatchObject({ prop: 'id', value: 'desc:person:berit:1' })
    expect(g.nodes.find(n => n.labels[0] === 'Name')!.ref).toMatchObject({ tmp: expect.any(String) })
  })

  it('names the ends outside the deleted set by their key, and marks which end it is', () => {
    const member = g.rels.find(r => r.type === 'MEMBER_OF')!
    expect(member.external).toBe('to')
    expect(member.to).toEqual({ labels: ['Unit'], prop: 'slug', value: 'ax' })
    expect(g.rels.find(r => r.type === 'CITES')!.to).toEqual({ labels: ['Source'], prop: 'id', value: 'src-1' })
    expect(g.rels.find(r => r.type === 'HAS_CONTENT')!.external).toBeNull()
  })

  it('refuses an end that has no key: it could not be put back', () => {
    expect(() => buildGathered('Person', 'berit', [person], [
      { type: 'X', props: {}, a: end('p', ['Person'], { slug: 'berit' }), b: end('z', ['Thing'], {}) },
    ])).toThrow(/no slug, id or key/)
  })

  it('is not found without the entity', () => {
    expect(() => buildGathered('Person', 'berit', [desc], [])).toThrow(/Not found/)
  })
})

describe('the summary and the listing', () => {
  const g = buildGathered('Person', 'berit', [person, desc], [
    { type: 'HAS_CONTENT', props: {}, a: end('p', ['Person'], { slug: 'berit' }), b: end('d', ['Description'], { id: 'desc:person:berit:1' }) },
    { type: 'MEMBER_OF',   props: {}, a: end('p', ['Person'], { slug: 'berit' }), b: end('u', ['Unit'], { slug: 'ax' }) },
    { type: 'HAS_IMAGE',   props: {}, a: end('p', ['Person'], { slug: 'berit' }), b: end('s', ['Source'], { id: 'img-1' }) },
  ])
  const now = new Date('2026-12-20T18:15:00Z')
  const snap = { version: 1 as const, kind: 'person', label: 'Person', slug: 'berit', name: 'Berit', at: stampOf(now), deletedAt: now.toISOString(), deletedBy: 'Jan', sanityId: 's1', nodes: g.nodes, rels: g.rels }

  it('counts descriptions, relations and images apart', () => {
    expect(summaryOf(snap)).toMatchObject({ descriptions: 1, relations: 1, images: 1, crew: 0 })
  })

  it('round-trips through the object metadata', () => {
    const s = summaryOf(snap)
    expect(fromMetadata(toMetadata(s))).toEqual(s)
    expect(fromMetadata({})).toBeNull()
  })

  it('keys and stamps', () => {
    expect(snap.at).toBe('20261220T181500Z')
    expect(stampToIso(snap.at)).toBe('2026-12-20T18:15:00Z')
    expect(TRASH_KEY_RE.exec(trashKey('person', 'berit', snap.at))?.slice(1)).toEqual(['person', 'berit', '20261220T181500Z'])
  })

  it('lists newest first, from the metadata only', async () => {
    const r2 = memoryR2()
    for (const [d, slug] of [['2026-12-01T10:00:00Z', 'a'], ['2026-12-03T10:00:00Z', 'b'], ['2026-12-02T10:00:00Z', 'c']] as const) {
      const at = stampOf(new Date(d))
      await r2.put(trashKey('person', slug, at), '{}', { customMetadata: toMetadata({ ...summaryOf(snap), slug, at, deletedAt: d }) })
    }
    await r2.put('deleted/person/junk/x.json', '{}')
    expect((await listTrash(r2 as unknown as R2Bucket)).map(s => s.slug)).toEqual(['b', 'c', 'a'])
  })
})
