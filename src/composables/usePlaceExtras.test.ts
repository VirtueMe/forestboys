import { describe, expect, it, vi } from 'vitest'
import { usePlaceExtras } from './usePlaceExtras.ts'
import { readQuery } from './useNeo4j.ts'

vi.mock('./useNeo4j.ts', () => ({ readQuery: vi.fn() }))

describe('usePlaceExtras', () => {
  it('reads the description and photos with the queries of the kind, one image per url', async () => {
    const rows: Record<string, unknown[]> = {
      'station.sections': [{ order: 1, content: '[]', citations: [], sourcedFrom: null }],
      'station.gallery': [{ url: '/images/a', caption: null }, { url: '/images/a', caption: null }],
      'relation.stationStays': [
        { targetSlug: 'b', targetName: 'Åse' }, { targetSlug: 'a', targetName: 'Ola' }, { targetSlug: 'b', targetName: 'Åse' },
      ],
    }
    vi.mocked(readQuery).mockImplementation((name: string) => Promise.resolve(rows[name]))
    const extras = usePlaceExtras()
    await extras.load('station', 'x')
    expect(vi.mocked(readQuery).mock.calls.map(c => c[0])).toEqual(['station.sections', 'station.gallery', 'relation.stationStays'])
    expect(extras.sections.value).toHaveLength(1)
    expect(extras.images.value.map(i => i.url)).toEqual(['/images/a'])
    expect(extras.people.value).toEqual([{ slug: 'a', name: 'Ola' }, { slug: 'b', name: 'Åse' }])
    expect(extras.failed.value).toEqual([])
  })

  it('names the part that failed and keeps the other', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(readQuery).mockImplementation((name: string) => (name === 'location.gallery'
      ? Promise.reject(new Error('nede'))
      : Promise.resolve([{ order: 1, content: '[]', citations: [], sourcedFrom: null }])))
    const extras = usePlaceExtras()
    await extras.load('location', 'x')
    expect(extras.sections.value).toHaveLength(1)
    expect(extras.images.value).toEqual([])
    expect(extras.failed.value).toEqual(['galleri'])
  })
})
