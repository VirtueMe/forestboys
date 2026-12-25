import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./useNeo4j.ts', () => ({ readQuery: vi.fn() }))

import { readQuery } from './useNeo4j.ts'
import { fetchEventDetailFromNeo4j } from './useEventsList.ts'

type Row = Record<string, unknown>

/** A pretend graph: it answers each named query of the loader by its name, and keeps what was asked. */
function graph(opts: { kind?: 'operation' | 'incident'; links?: Row[] }) {
  const asked: string[] = []
  vi.mocked(readQuery).mockImplementation((name: string) => {
    asked.push(name)
    if (name === 'event.head') return Promise.resolve([{ kind: opts.kind ?? 'operation', title: 'NRK Første sending fra BBC', date: '1940-04-09', organization: 'Norge', district: 'Norge' }])
    if (name.endsWith('Links')) return Promise.resolve(opts.links ?? [])
    return Promise.resolve([])
  })
  return asked
}

describe('fetchEventDetailFromNeo4j: Nyttige lenker', () => {
  beforeEach(() => { vi.mocked(readQuery).mockReset() })

  it('returns the sources the event is referenced in as links, in the shape EventPanel reads', async () => {
    graph({
      links: [
        { id: 'src:1', title: 'BBC Homeservice Artil 1940', url: 'https://genome.ch.bbc.co.uk/schedules/service_home_service/1940-04-09' },
        { id: 'src:2', title: 'Hartivg Kiran 9 april ', url: 'https://www.nb.no/items/47d82876b74ba5ff3aecc814f6a7912b' },
      ],
    })
    const detail = (await fetchEventDetailFromNeo4j('nrk-1'))?.detail
    expect(detail?.links).toEqual([
      { _key: 'src:1', sourceId: 'src:1', title: 'BBC Homeservice Artil 1940', link: 'https://genome.ch.bbc.co.uk/schedules/service_home_service/1940-04-09' },
      { _key: 'src:2', sourceId: 'src:2', title: 'Hartivg Kiran 9 april', link: 'https://www.nb.no/items/47d82876b74ba5ff3aecc814f6a7912b' },
    ])
  })

  it('has no links, not an empty list, when the event is referenced nowhere', async () => {
    graph({ links: [] })
    expect((await fetchEventDetailFromNeo4j('nrk-1'))?.detail.links).toBeUndefined()
  })

  it('keeps a link that has no title, so the panel can show its address', async () => {
    graph({ links: [{ id: null, title: null, url: 'https://example.org/a' }, { id: 's', title: '   ', url: 'https://example.org/b' }] })
    const links = (await fetchEventDetailFromNeo4j('nrk-1'))?.detail.links
    expect(links).toEqual([
      { _key: 'https://example.org/a', title: undefined, link: 'https://example.org/a' },
      { _key: 's', sourceId: 's', title: undefined, link: 'https://example.org/b' },
    ])
  })

  it('asks for everything of an incident by the incident\'s own queries, and of an operation by the operation\'s', async () => {
    const incident = graph({ kind: 'incident', links: [] })
    await fetchEventDetailFromNeo4j('some-incident')
    expect(incident).toContain('event.incidentLinks')
    expect(incident).toContain('event.incidentAtLocation')
    expect(incident.filter(n => n.startsWith('event.operation'))).toEqual([])

    const operation = graph({ kind: 'operation', links: [] })
    await fetchEventDetailFromNeo4j('some-operation')
    expect(operation).toContain('event.operationLinks')
    expect(operation).toContain('event.operationToLocation')
    expect(operation.filter(n => n.startsWith('event.incident'))).toEqual([])
  })
})

describe('fetchEventDetailFromNeo4j: a slug the graph does not have', () => {
  beforeEach(() => { vi.mocked(readQuery).mockReset() })

  it('returns null, so the page says «Hendelsen ble ikke funnet» and nothing is read from elsewhere', async () => {
    vi.mocked(readQuery).mockResolvedValue([])
    expect(await fetchEventDetailFromNeo4j('missing')).toBeNull()
  })
})
