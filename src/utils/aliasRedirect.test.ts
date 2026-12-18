import { describe, expect, it, vi } from 'vitest'
import { aliasRedirect } from './aliasRedirect.ts'

const read = vi.hoisted(() => vi.fn())
vi.mock('../composables/useNeo4j.ts', () => ({ readQuery: read }))

/** A pretend database holding aliases as `route|old → new`. */
const db = (aliases: Record<string, string>) => (_name: string, params: Record<string, unknown>) => {
  const { route, slug } = params as { route: string; slug: string }
  const to = aliases[`${route}|${slug}`]
  return Promise.resolve(to ? [{ slug: to }] : [])
}

describe('aliasRedirect', () => {
  read.mockImplementation(db({ '/person/|old-name': 'new-name', '/map/|gammelt-sted': 'nytt-sted', '/events/|ax-0013': 'ax-13' }))

  it('sends an old address to the page, keeping what follows the slug', async () => {
    expect(await aliasRedirect('/person/old-name')).toBe('/person/new-name')
    expect(await aliasRedirect('/person/old-name/medlemmer')).toBe('/person/new-name/medlemmer')
    expect(await aliasRedirect('/events/ax-0013')).toBe('/events/ax-13')
  })
  it('keeps the prefix the reader used: /location/ is a second address of /map/', async () => {
    expect(await aliasRedirect('/location/gammelt-sted')).toBe('/location/nytt-sted')
    expect(await aliasRedirect('/map/gammelt-sted')).toBe('/map/nytt-sted')
  })
  it('knows nothing of a slug that is no alias, a path that is no page, or the create form', async () => {
    expect(await aliasRedirect('/person/nobody')).toBeNull()
    expect(await aliasRedirect('/people')).toBeNull()
    expect(await aliasRedirect('/admin/users')).toBeNull()
    expect(await aliasRedirect('/person/new')).toBeNull()
    expect(await aliasRedirect('/district/old-name')).toBeNull()          // a Unit has no aliases
  })
  it('reads an encoded slug', async () => {
    read.mockImplementation(db({ '/person/|kåre': 'kaare' }))
    expect(await aliasRedirect('/person/k%C3%A5re')).toBe('/person/kaare')
  })
})
