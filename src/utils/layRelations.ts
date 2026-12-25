/** A working copy's relations laid over the published lists, as the editor's page shows them (#539). */

import type { Section } from '../components/SectionsEditor.vue'
import type { RelationEntry } from '../components/relation/RelationStrategy.ts'
import type { LinkChange, NoteChange, RelationList } from './relationChanges.ts'
import type { UnitMember } from '../composables/useUnitData.ts'

/** `order`: the slugs of an ordered list whose order changed with the copy. */
export function layRelations(
  published: RelationEntry[], list: RelationList, links: LinkChange[], notes: NoteChange<Section>[], order?: string[],
): RelationEntry[] {
  let out = published
  for (const c of links.filter(l => l.list === list)) {
    const same = (e: RelationEntry) => c.edgeId ? e.edgeId === c.edgeId : e.targetSlug === c.targetSlug
    const target = { targetSlug: c.targetSlug, targetName: c.targetName }
    if (c.action === 'remove') out = out.filter(e => !same(e))
    else if (out.some(same)) out = out.map(e => same(e) ? { ...e, ...target, ...c.fields } : e)
    else out = [...out, {
      ...target, startDate: null, endDate: null, sections: [], hasDescription: false,
      ...(c.edgeId ? { edgeId: c.edgeId } : {}), ...c.fields,
    }]
  }
  for (const n of notes.filter(x => x.list === list)) {
    out = out.map(e => (e.edgeId ?? e.targetSlug) === n.key ? { ...e, sections: n.sections, hasDescription: n.sections.length > 0 } : e)
  }
  if (order) {
    const place = (e: RelationEntry) => { const i = order.indexOf(e.targetSlug); return i < 0 ? order.length : i }
    out = [...out].sort((a, b) => place(a) - place(b))
  }
  return out
}

/**
 * A unit page's member list after its own links have been laid (#583). The page also lists the sub-units' members, so
 * only what differs between `published` and `laid` (the unit's own links, before and after) is applied to it. `order`
 * puts the unit's own members first, as the page does.
 */
export function layMembers(members: UnitMember[], published: RelationEntry[], laid: RelationEntry[], order?: string[]): UnitMember[] {
  const removed = new Set(published.filter(p => !laid.some(e => e.targetSlug === p.targetSlug)).map(p => p.targetSlug))
  // `layRelations` hands back the same object for a link it did not touch.
  const changed = new Map(laid.filter(e => !published.includes(e)).map(e => [e.targetSlug, e]))
  const fields = (e: RelationEntry) => ({ role: e.role ?? null, startDate: e.startDate, endDate: e.endDate })

  const out = members
    .filter(m => !removed.has(m.slug))
    .map(m => { const e = changed.get(m.slug); return e ? { ...m, ...fields(e) } : m })
  for (const e of changed.values()) {
    if (out.some(m => m.slug === e.targetSlug)) continue
    out.push({ slug: e.targetSlug, name: e.targetName, rank: null, status: null, description: null, sourceRefs: null, ...fields(e) })
  }
  if (!order) return out
  const place = (m: UnitMember) => { const i = order.indexOf(m.slug); return i < 0 ? order.length : i }
  return out.sort((a, b) => place(a) - place(b))
}
