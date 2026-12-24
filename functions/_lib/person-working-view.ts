/**
 * A Person's working copy as the editor's page lays it over the published person (#539): links and notes by the slugs the
 * page uses, targets and sources with their names.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadPageIndex } from './working-refs.ts'
import { loadCopy, personSections, type Person } from './person-working.ts'
import { RELATION_GROUPS, type GroupName } from './person-working-relations.ts'
import type { BundleOp, NoteName } from './bundle-validate.ts'
import type { LinkChange, NoteChange, RelationList } from '../../src/utils/relationChanges.ts'
import { hasChanges } from '../../src/utils/workingCopy.ts'
import { referredKeys, toSlugs } from '../../src/utils/workingRefs.ts'

type EdgeOp = Extract<BundleOp, { op: 'add-edge' | 'remove-edge' }>

const NOTE_LISTS: Record<NoteName, RelationList> = {
  membership: 'memberships', attendance: 'attendances', incident: 'incidents', operation: 'operations', stay: 'stays', rank: 'ranks',
}

const groupOf = (type: string) => (Object.keys(RELATION_GROUPS) as GroupName[]).find(g => RELATION_GROUPS[g].type === type)!

interface Target { ref: string; name: string | null; tier: number | null; startDate: string | null; endDate: string | null }

async function targets(env: Neo4jEnv, refs: string[]): Promise<Map<string, Target>> {
  if (!refs.length) return new Map()
  const rows = await runCypher<Target>(env, `
    MATCH (t:Unit|Operation|Incident|Location|Station|Rank) WHERE labels(t)[0] + ':' + t.slug IN $refs
    RETURN labels(t)[0] + ':' + t.slug AS ref,
           CASE WHEN t:Operation THEN t.codeName ELSE coalesce(t.canonicalName, t.title) END AS name,
           t.tier AS tier,
           CASE WHEN t:Operation THEN coalesce(t.date, t.startDate) WHEN t:Incident THEN t.date END AS startDate,
           CASE WHEN t:Operation THEN t.endDate END AS endDate`, { refs }, 'Read')
  return new Map(rows.map(r => [r.ref, r]))
}

interface SourceRow { id: string; title: string | null; url: string | null; authorFreeText: string | null; license: string | null; attribution: string | null }
interface Sourced { order: number; content: string; citations?: { inline: boolean; sourceId: string }[]; sourcedFromId?: string | null }

async function withSources(env: Neo4jEnv, sections: Sourced[]) {
  const ids = sections.flatMap(s => [...(s.citations ?? []).map(c => c.sourceId), ...(s.sourcedFromId ? [s.sourcedFromId] : [])])
  const rows = ids.length ? await runCypher<SourceRow>(env, `
    MATCH (s:Source) WHERE s.id IN $ids
    RETURN s.id AS id, s.title AS title, s.url AS url, s.authorFreeText AS authorFreeText, s.license AS license, s.attribution AS attribution`, { ids }, 'Read') : []
  const source = (id: string) => rows.find(s => s.id === id) ?? { id, title: null, url: null, authorFreeText: null, license: null, attribution: null }
  return (list: Sourced[]) => [...list].sort((a, b) => a.order - b.order).map(s => ({
    order: s.order, content: s.content,
    citations: (s.citations ?? []).map(c => ({ inline: c.inline, source: source(c.sourceId) })),
    sourcedFrom: s.sourcedFromId ? source(s.sourcedFromId) : null,
  }))
}

export async function copyView(env: Neo4jEnv, bucket: R2Bucket, person: Person) {
  const { copy, etag } = await loadCopy(bucket, person)
  const props = copy.ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')?.props ?? {}
  const described = copy.ops.some(o => o.op === 'set-description' || o.op === 'remove-description')
  const live = described ? await personSections(env, person.slug) : []
  const ix = await loadPageIndex(env, referredKeys(copy.ops, live.map(s => s.content)))
  const ops = toSlugs(copy.ops, ix).value

  const byOrder = new Map<number, Sourced>(live.map(s => [s.order, s]))
  for (const op of ops) {
    if (op.op === 'remove-description') byOrder.delete(op.order)
    if (op.op === 'set-description') byOrder.set(op.order, op)
  }

  const edges = ops.filter((o): o is EdgeOp => o.op === 'add-edge' || o.op === 'remove-edge')
  const at = await targets(env, edges.map(o => o.to))
  const links: LinkChange[] = []
  let knownRank = null
  for (const op of edges) {
    const list = groupOf(op.type)
    const [label, slug] = [op.to.slice(0, op.to.indexOf(':')), op.to.slice(op.to.indexOf(':') + 1)]
    const target = at.get(op.to)
    const name = target?.name ?? slug
    if (list === 'rank') {
      if (op.op === 'add-edge') knownRank = { rankSlug: slug, rankName: name, tier: target?.tier ?? null, state: 'verified', sourceRef: 'admin-edit' }
      continue
    }
    const { from, to, ...rest } = op.op === 'add-edge' ? op.props ?? {} : {}
    const fields = {
      ...rest,
      // The rank history holds its period as `from`/`to`; an event's dates are the event's own.
      ...(list === 'ranks' && op.op === 'add-edge' ? { startDate: from, endDate: to } : {}),
      ...(list === 'operations' || list === 'incidents' ? { startDate: target?.startDate ?? null, endDate: target?.endDate ?? null } : {}),
    } as LinkChange['fields']
    delete (fields as Record<string, unknown>).sourceRef
    links.push({
      list,
      action: op.op === 'remove-edge' ? 'remove' : op.was ? 'change' : 'add',
      targetSlug: list === 'stays' ? `${label.toLowerCase()}:${slug}` : slug,
      targetName: name,
      edgeId: op.edgeId ?? null,
      fields,
    })
  }

  const noteOps = ops.filter((o): o is Extract<BundleOp, { op: 'set-note' }> => o.op === 'set-note')
  const sourced = await withSources(env, [...byOrder.values(), ...noteOps.flatMap(o => o.sections)])
  const notes: NoteChange[] = noteOps.map(o => ({
    list: NOTE_LISTS[o.note],
    key:  o.note === 'stay' || o.note === 'rank' ? o.target : o.target.slice(o.target.indexOf(':') + 1),
    sections: sourced(o.sections),
  }))

  return {
    etag,
    pending: hasChanges(copy),
    editors: copy.editors,
    stamps: copy.stamps ?? {},
    props,
    sections: described ? sourced([...byOrder.values()]) : null,
    links,
    notes,
    knownRank,
  }
}
