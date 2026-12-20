import { describe, expect, it } from 'vitest'
import { actorOf, changeStatement } from './entity-facade.ts'

describe('entity facade, without a database', () => {
  it('keeps only the id and the name of the session user', () => {
    expect(actorOf({ id: 'u1', name: 'Jan', email: 'x@y.z', role: 'admin' } as never)).toEqual({ id: 'u1', name: 'Jan' })
  })

  it('builds the change statement with one entry per summary name', () => {
    const s = changeStatement(['Operation', 'Incident'], 'a', { action: 'edited', actor: { id: 'u1' }, via: 'editor', summary: ['home', 'home', 'sections'], at: '2026-01-01T00:00:00Z', id: 'x' })
    expect(s.statement).toContain('(e:`Operation`|`Incident` {slug: $slug})')
    expect(s.parameters).toMatchObject({ slug: 'a', labels: ['Operation', 'Incident'], change: { id: 'x', at: '2026-01-01T00:00:00Z', action: 'edited', actor: 'u1', actorName: null, via: 'editor', summary: ['home', 'sections'] } })
  })

  it('refuses a label or property name that is not a plain name', () => {
    expect(() => changeStatement(['Person`) DETACH DELETE (n'], 'a', { action: 'edited', actor: { id: 'u' }, via: 'editor' })).toThrow('Not a label')
    expect(() => changeStatement([], 'a', { action: 'edited', actor: { id: 'u' }, via: 'editor' })).toThrow('Not a label')
  })
})
