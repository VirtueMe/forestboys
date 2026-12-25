/**
 * A Person's working copy as the editor's page lays it over the published person (#539): links and notes by the slugs the
 * page uses, targets and sources with their names.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadPageIndex } from './working-refs.ts'
import { changeKey, isStub, loadCopy, personSections, type Person } from './person-working.ts'
import { readNote } from './working-ops.ts'
import { RELATION_GROUPS, type GroupName } from './person-working-relations.ts'
import type { BundleOp, NoteName } from './bundle-validate.ts'
import type { Change, LinkChange, NoteChange, RelationList } from '../../src/utils/relationChanges.ts'
import { blocksToText } from '../../src/utils/portableText.ts'
import { hasChanges, type WorkingCopy } from '../../src/utils/workingCopy.ts'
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

const by = (copy: WorkingCopy, key: string) => {
  const stamp = copy.stamps?.[key]
  return stamp ? { name: stamp.name, at: stamp.at } : null
}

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

const FIELD_LABELS: Record<string, string> = {
  canonicalName: 'Navn', slug: 'Adresse', secretName: 'Dekknavn', birthYear: 'Fødselsår', home: 'Hjemsted', type: 'Type',
}
const VALUE_LABELS: Record<string, string> = { civilian: 'Sivil', soldier: 'Soldat', true: 'ja', false: 'nei' }

const asText = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null
  const text = Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v)
  return VALUE_LABELS[text] ?? text
}
const textOf = (content: string): string => {
  try { return blocksToText(JSON.parse(content)) } catch { return content }
}
/** A link's published properties in one line, the period as a period. */
const wasText = (was: Record<string, unknown> | null | undefined): string | null => {
  if (!was) return null
  const { startDate, endDate, from, to, ...rest } = was
  const period = [asText(startDate ?? from), asText(endDate ?? to)]
  const parts = [period.some(Boolean) ? period.map(d => d ?? '').join('–') : null, ...Object.values(rest).map(asText)]
  return parts.filter(Boolean).join(', ') || null
}

export async function copyView(env: Neo4jEnv, bucket: R2Bucket, person: Person) {
  const { copy, etag } = await loadCopy(bucket, person)
  const props = copy.ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')?.props ?? {}
  const described = copy.ops.some(o => o.op === 'set-description' || o.op === 'remove-description')
  const live = described ? await personSections(env, person.slug) : []
  const ix = await loadPageIndex(env, referredKeys(copy.ops, live.map(s => s.content)))
  // One at a time, so each keeps its own beside it: a removal of a gone page's link translates to nothing.
  const held = new Map<BundleOp, BundleOp>()
  const ops = copy.ops.flatMap(own => toSlugs([own], ix).value.map(op => { held.set(op, own); return op }))

  const byOrder = new Map<number, Sourced>(live.map(s => [s.order, s]))
  for (const op of ops) {
    if (op.op === 'remove-description') byOrder.delete(op.order)
    if (op.op === 'set-description') byOrder.set(op.order, op)
  }

  const edges = ops.filter((o): o is EdgeOp => o.op === 'add-edge' || o.op === 'remove-edge')
  const at = await targets(env, edges.map(o => o.to))
  const links: LinkChange[] = []
  let knownRank = null
  const changes: Change[] = []
  // A role is stored by its key; the editors know it by its name.
  const roles = edges.some(o => o.was?.role)
    ? new Map((await runCypher<{ key: string; name: string }>(env, `MATCH (r:Role) RETURN r.key AS key, r.name AS name`, {}, 'Read')).map(r => [r.key, r.name]))
    : new Map<string, string>()
  const named = (was: Record<string, unknown> | null | undefined) =>
    was && typeof was.role === 'string' ? { ...was, role: roles.get(was.role) ?? was.role } : was
  // The stamps and the undo go by the copy's own keys, which name pages by id.
  const stamped = (op: BundleOp) => {
    const key = changeKey(held.get(op) ?? op)
    return { key, by: by(copy, key) }
  }
  for (const op of edges) {
    const list = groupOf(op.type)
    const [label, slug] = [op.to.slice(0, op.to.indexOf(':')), op.to.slice(op.to.indexOf(':') + 1)]
    const target = at.get(op.to)
    const name = target?.name ?? slug
    if (list === 'rank') {
      // The known rank is one choice: its removal and its new link are marked, and undone, as one.
      const before = edges.find(o => o.type === op.type && o.op === 'remove-edge')
      if (op.op === 'add-edge' || !edges.some(o => o.type === op.type && o.op === 'add-edge')) {
        changes.push({
          key: 'rank', by: stamped(op).by, at: 'rank', action: op.op === 'remove-edge' ? 'remove' : before ? 'change' : 'add',
          label: name, published: before ? at.get(before.to)?.name ?? null : null,
        })
      }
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
    const action = op.op === 'remove-edge' ? 'remove' : op.was ? 'change' : 'add'
    const targetSlug = list === 'stays' ? `${label.toLowerCase()}:${slug}` : slug
    changes.push({ ...stamped(op), at: list, target: op.edgeId ?? targetSlug, action, label: name, published: wasText(named(op.was)) })
    links.push({
      list,
      action,
      targetSlug,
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

  for (const o of noteOps) {
    const published = await readNote(env, person.slug, o.note, o.target)
    const key = o.note === 'stay' || o.note === 'rank' ? o.target : o.target.slice(o.target.indexOf(':') + 1)
    changes.push({
      ...stamped(o), at: NOTE_LISTS[o.note], target: key,
      action: !o.sections.length ? 'remove' : published.length ? 'change' : 'add',
      label: 'Beskrivelse', published: published.map(x => textOf(x.content ?? '[]')).join('\n') || null,
    })
  }
  for (const [field, c] of Object.entries(props)) {
    changes.push({ key: `prop:${field}`, by: by(copy, `prop:${field}`), at: 'field', target: field, action: 'change', label: FIELD_LABELS[field] ?? field, published: asText(c.from) })
  }
  for (const op of ops) {
    if (op.op !== 'set-description' && op.op !== 'remove-description') continue
    const published = live.find(x => x.order === op.order)
    changes.push({
      ...stamped(op), at: 'description', action: op.op === 'remove-description' ? 'remove' : published ? 'change' : 'add',
      label: `Del ${op.order}`, published: published ? textOf(published.content) : null,
    })
  }

  // Publishing makes a ranked person a soldier (person-working.ts): shown now, and undone with the rank.
  const ranked = edges.find(o => o.type === 'RANK' && o.op === 'add-edge')
  const soldier = !!ranked && !props.type && person.props.type_sourceRef !== 'admin-edit' && person.props.type !== 'soldier'
  if (soldier) changes.push({ key: 'rank', by: stamped(ranked).by, at: 'field', target: 'type', action: 'change', label: 'Type', published: asText(person.props.type) })

  return {
    etag,
    // A draft has no published version to differ from.
    changes: person.props.state === 'draft' ? [] : changes,
    pending: hasChanges(copy),
    // Never published (#542): there is nothing to discard to.
    stub: isStub(person.props),
    editors: copy.editors,
    stamps: copy.stamps ?? {},
    props: soldier ? { ...props, type: { from: person.props.type ?? null, to: 'soldier' } } : props,
    sections: described ? sourced([...byOrder.values()]) : null,
    links,
    notes,
    knownRank,
  }
}
