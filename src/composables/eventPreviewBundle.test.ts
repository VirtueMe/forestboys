/**
 * The preview of the test bundle (#468): what it shows is the fixture's `links`, which
 * functions/api/admin/proposals/event-preview.neo4j.test.ts holds the accept to.
 */
import { describe, expect, it } from 'vitest'
import { emptyEventLinks, linkedRefs, mergeEventLinks, EVENT_LINK_SLOTS, type PreviewBundleEntry } from './eventPreviewLinks.ts'
import type { EntityPayload } from './useProposalBundle.ts'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
// As text: imported as a module by this project and by the server's, the combined type-check fails inside Vue's types.
import raw from '../../functions/api/admin/proposals/event-preview-bundle.json?raw'

const fixture = JSON.parse(raw) as {
  seed:    { nodes: { kind: string; slug: string }[]; edges: { from: string; type: string; to: string }[] }
  entries: { entityId: string; ops: unknown[] }[]
  links:   Record<string, Record<string, string[]>>
}

const entries: PreviewBundleEntry[] = fixture.entries.map(e => ({
  status: 'pending',
  payload: { ...e, derivedFrom: { source: { site: 'https://a.example', path: '/x' } }, source: 's', generatedAt: 'now' } as unknown as EntityPayload,
}))

const row = (slug: string): RelationEntry =>
  ({ targetSlug: slug, targetName: slug, startDate: null, endDate: null, sections: [], hasDescription: false })
const seeded = new Set(fixture.seed.nodes.map(n => `${n.kind}:${n.slug}`))
const SLOT: Record<string, 'transport' | 'fromStation' | 'toStation'> = { USED: 'transport', FROM_STATION: 'fromStation', TO_STATION: 'toStation' }

describe('the event preview test bundle', () => {
  it.each(Object.entries(fixture.links))('shows %s as the accept leaves it', (slug, expected) => {
    const entityId = `Operation:${slug}`
    const live = emptyEventLinks()
    for (const e of fixture.seed.edges.filter(e => e.from === entityId)) live[SLOT[e.type]].push(row(e.to.split(':')[1]))
    const graphNames = new Map(linkedRefs(entries, entityId).filter(r => seeded.has(r)).map(r => [r, r]))

    const links = mergeEventLinks({ entityId, bundleId: 'bundle:x:t', live, entries, graphNames })

    expect(EVENT_LINK_SLOTS.flatMap(s => links[s]).filter(e => e.targetState === 'missing')).toEqual([])
    const after = Object.fromEntries(EVENT_LINK_SLOTS
      .map(s => [s, links[s].filter(e => !e.pendingRemoval).map(e => e.targetSlug)] as const)
      .filter(([, v]) => v.length))
    expect(after).toEqual(expected)
  })
})
