import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./neo4j.ts', () => ({ runCypher: vi.fn() }))
vi.mock('./working-copies.ts', () => ({ listWorkingCopies: vi.fn() }))

import { decorateNames } from './working-names.ts'
import { runCypher } from './neo4j.ts'
import { listWorkingCopies } from './working-copies.ts'

const env = { NEO4J_URI: 'x', NEO4J_USERNAME: 'x', NEO4J_PASSWORD: 'x' }
const bucket = {} as R2Bucket
const columns = { slug: 'slug', name: 'name' }
const copy = (id: string, name: string) => ({ kind: 'person' as const, id, name, editor: 'e', at: '' })
const rows = () => [{ slug: 'a', name: 'Ada' }, { slug: 'b', name: null }, { slug: 'c', name: 'Cid' }]

beforeEach(() => {
  vi.mocked(runCypher).mockReset()
  vi.mocked(listWorkingCopies).mockReset()
})

describe('decorateNames', () => {
  it('names a row from its copy, and marks a published one only', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([copy('1', 'Ada Ny'), copy('2', 'Bo')])
    vi.mocked(runCypher).mockResolvedValue([{ id: '1', slug: 'a', state: 'published' }, { id: '2', slug: 'b', state: 'draft' }])
    const list = rows()
    await decorateNames(env, bucket, list, columns)
    expect(list).toEqual([{ slug: 'a', name: 'Ada Ny', changed: true }, { slug: 'b', name: 'Bo' }, { slug: 'c', name: 'Cid' }])
  })

  it('in a list of several kinds, names only the rows of the copy\'s kind (#583)', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([{ ...copy('1', 'Ny enhet'), kind: 'unit' }, copy('2', 'En person')])
    vi.mocked(runCypher).mockResolvedValue([{ id: '1', slug: 'x', state: 'published' }])
    const list = [{ slug: 'x', name: 'Organisasjon', label: 'Organization' }, { slug: 'x', name: 'Enhet', label: 'Unit' }]
    await decorateNames(env, bucket, list, { ...columns, kind: 'unit', only: { column: 'label', values: ['Unit'] } })
    expect(list.map(r => r.name)).toEqual(['Organisasjon', 'Ny enhet'])
  })

  it('names the district of nested events, and marks neither them nor their row (#592)', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([{ ...copy('1', 'Nytt distrikt'), kind: 'unit' }])
    vi.mocked(runCypher).mockResolvedValue([{ id: '1', slug: 'd', state: 'published' }])
    const list = [{ slug: 'l', events: [{ district: 'Distrikt', districtSlug: 'd' }, { district: null, districtSlug: null }] }]
    await decorateNames(env, bucket, list, { kind: 'unit', slug: 'districtSlug', name: 'district', mark: false, within: 'events' })
    expect(list).toEqual([{ slug: 'l', events: [{ district: 'Nytt distrikt', districtSlug: 'd' }, { district: null, districtSlug: null }] }])
  })

  it('asks the graph nothing when there is no copy, and the store nothing when there is no row', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([])
    await decorateNames(env, bucket, rows(), columns)
    await decorateNames(env, bucket, [], columns)
    expect(runCypher).not.toHaveBeenCalled()
    expect(listWorkingCopies).toHaveBeenCalledTimes(1)
  })

  it('keeps the birth year after the name, and sorts again', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([copy('1', 'Åse')])
    vi.mocked(runCypher).mockResolvedValue([{ id: '1', slug: 'a', state: 'published', birthYear: 1920 }])
    const list: Record<string, unknown>[] = [{ slug: 'a', name: 'Ada (1920)', birthYear: 1920 }, { slug: 'c', name: 'Cid' }]
    await decorateNames(env, bucket, list, { ...columns, year: 'birthYear', sort: true })
    expect(list.map(r => r.name)).toEqual(['Cid', 'Åse (1920)'])
  })

  it('a search finds a page by its copy\'s name, also when the graph found none, and keeps to the limit', async () => {
    vi.mocked(listWorkingCopies).mockResolvedValue([copy('1', 'Kari Ny'), copy('2', 'Per')])
    vi.mocked(runCypher).mockResolvedValue([{ id: '1', slug: 'a', state: 'draft' }, { id: '2', slug: 'b', state: 'published' }])
    const spec = { ...columns, search: { param: 'q', limit: 1 } }
    const none: Record<string, unknown>[] = []
    await decorateNames(env, bucket, none, spec, { q: 'ny' })
    expect(none).toEqual([{ slug: 'a', name: 'Kari Ny' }])

    const full: Record<string, unknown>[] = [{ slug: 'z', name: 'Anny' }]
    await decorateNames(env, bucket, full, spec, { q: 'NY' })
    expect(full).toEqual([{ slug: 'z', name: 'Anny' }])
  })

  it('leaves the names as the graph has them when the store cannot be read, and gives a nameless row its slug (#542)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(listWorkingCopies).mockRejectedValue(new Error('down'))
    const list = rows()
    await decorateNames(env, bucket, list, columns)
    expect(list).toEqual([{ slug: 'a', name: 'Ada' }, { slug: 'b', name: 'b' }, { slug: 'c', name: 'Cid' }])
  })
})
