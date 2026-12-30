/**
 * A working copy as the editor's page lays it over the published page (#539, #583): links and notes by the slugs the
 * page uses, targets and sources with their names.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadPageIndex } from './working-refs.ts'
import { changeKey, entitySections, isStub, loadCopy, otherEnd, selfRef, type Entity } from './entity-working.ts'
import { readNote } from './working-ops.ts'
import { readNames } from './names.ts'
import { listWorkingCopies } from './working-copies.ts'
import { STATION_CATEGORY_LABEL, isStationCategory } from '../../src/utils/stationCategory.ts'
import { EQUIPMENT_TYPE_LABEL } from '../../src/utils/equipmentType.ts'
import { RELATION_GROUPS, inGroup, liveLinks, type GroupName } from './entity-working-relations.ts'
import { crewText, crewView } from './working-crew.ts'
import type { BundleOp, NoteName } from './bundle-validate.ts'
import type { Change, LinkChange, NoteChange, RelationList } from '../../src/utils/relationChanges.ts'
import { blocksToText } from '../../src/utils/portableText.ts'
import { hasChanges, type WorkingCopy } from '../../src/utils/workingCopy.ts'
import { referredKeys, toSlugs } from '../../src/utils/workingRefs.ts'

type EdgeOp = Extract<BundleOp, { op: 'add-edge' | 'remove-edge' }>

const NOTE_LISTS: Partial<Record<string, Partial<Record<NoteName, RelationList>>>> = {
  person:   { membership: 'memberships', attendance: 'attendances', incident: 'incidents', operation: 'operations', stay: 'stays', rank: 'ranks' },
  unit:     { membership: 'members', attendance: 'attendees' },
  location: { stay: 'stays' },
  station:  { stay: 'stays' },
  event:    { operation: 'people', incident: 'people' },
  organization: { 'member-unit': 'units' },
}

const onSelf = (name: GroupName, self: string) => {
  const group = RELATION_GROUPS[name]
  return !('on' in group) || self.startsWith(`${group.on}:`)
}

// By the type alone when no list takes the target's label: an event can have changed kind since it was linked.
const groupOf = (kind: string, op: EdgeOp, self: string): GroupName | undefined => {
  const same = (Object.keys(RELATION_GROUPS) as GroupName[]).filter(g => RELATION_GROUPS[g].kind === kind && RELATION_GROUPS[g].type === op.type && onSelf(g, self))
  return same.find(g => inGroup(g, op, self)) ?? same[0]
}

/** The page's name for a group's list. */
const listOf = (name: GroupName): RelationList | 'rank' => {
  const group = RELATION_GROUPS[name]
  return 'list' in group ? group.list : name as RelationList
}

interface Target { id: string | null; ref: string; name: string | null; tier: number | null; startDate: string | null; endDate: string | null }

async function targets(env: Neo4jEnv, bucket: R2Bucket, refs: string[]): Promise<Map<string, Target>> {
  if (!refs.length) return new Map()
  const rows = await runCypher<Target>(env, `
    MATCH (t:Person|Unit|Operation|Incident|Location|Station|Rank|Organization|Transport|EquipmentType) WHERE labels(t)[0] + ':' + t.slug IN $refs
    RETURN labels(t)[0] + ':' + t.slug AS ref, t.id AS id,
           CASE WHEN t:Operation THEN t.codeName ELSE coalesce(t.canonicalName, t.title, t.name) END AS name,
           t.tier AS tier,
           CASE WHEN t:Operation THEN coalesce(t.date, t.startDate) WHEN t:Incident THEN t.date END AS startDate,
           CASE WHEN t:Operation THEN t.endDate END AS endDate`, { refs }, 'Read')
  // A stub has no name in the graph (#542): it is in its working copy.
  if (rows.some(r => r.name === null)) {
    const names = new Map((await listWorkingCopies(bucket)).map(c => [c.id, c.name]))
    for (const r of rows) r.name ??= (r.id && names.get(r.id)) || null
  }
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
  lat: 'Breddegrad', lng: 'Lengdegrad', category: 'Kategori', sourceRefs: 'Kilder', activeFrom: 'Aktiv fra', activeTo: 'Aktiv til',
  formalName: 'Formelt navn', abbreviation: 'Forkortelse', sortingName: 'Sorteringsnavn', codeName: 'Navn', title: 'Navn', date: 'Dato', color: 'Farge', country: 'Land', kind: 'Kategori', unit: 'Enhet', regser: 'Registrering', reserve: 'Reserve', subtype: 'Undertype', period: 'Periode', foundedDate: 'Etablert', dissolvedDate: 'Oppløst',
}
const VALUE_LABELS: Record<string, string> = { civilian: 'Sivil', soldier: 'Soldat', aircraft: 'Fly', vessel: 'Fartøy', true: 'ja', false: 'nei' }

const asText = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null
  const text = Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v)
  return VALUE_LABELS[text] ?? text
}
/** `<source-id>#page:A163` by the source's title, the place in it kept. */
async function sourceNames(env: Neo4jEnv, refs: unknown): Promise<string | null> {
  if (!Array.isArray(refs) || !refs.length) return null
  const split = (refs as string[]).map(ref => { const i = ref.indexOf('#'); return i < 0 ? [ref, ''] : [ref.slice(0, i), ref.slice(i)] })
  const rows = await runCypher<{ id: string; title: string | null }>(env,
    `MATCH (s:Source) WHERE s.id IN $ids RETURN s.id AS id, s.title AS title`, { ids: split.map(([id]) => id) }, 'Read')
  return split.map(([id, at]) => `${rows.find(r => r.id === id)?.title ?? id}${at}`).join(', ')
}
const textOf = (content: string): string => {
  try { return blocksToText(JSON.parse(content)) } catch { return content }
}
/** A link's published properties in one line, the period as a period. */
const wasText = (was: Record<string, unknown> | null | undefined): string | null => {
  if (!was) return null
  // A link's place in the list is said by itself, when the place is what changed.
  const { startDate, endDate, from, to, ...rest } = was
  delete rest.order
  const period = [asText(startDate ?? from), asText(endDate ?? to)]
  const parts = [period.some(Boolean) ? period.map(d => d ?? '').join('–') : null, ...Object.values(rest).map(asText)]
  return parts.filter(Boolean).join(', ') || null
}

export async function copyView(env: Neo4jEnv, bucket: R2Bucket, entity: Entity) {
  const { copy, etag } = await loadCopy(bucket, entity)
  const self = selfRef(entity)
  const slugSelf = `${entity.label}:${entity.slug}`
  const props = copy.ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')?.props ?? {}
  const described = copy.ops.some(o => o.op === 'set-description' || o.op === 'remove-description')
  const live = described ? await entitySections(env, entity) : []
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
  const at = await targets(env, bucket, edges.map(o => otherEnd(o, slugSelf)))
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
    const key = changeKey(held.get(op) ?? op, self)
    return { key, by: by(copy, key) }
  }
  for (const op of edges) {
    // A link no list of this kind shows is still published; it only has no row to mark.
    const group = groupOf(entity.kind, op, slugSelf)
    if (!group) continue
    const list = listOf(group)
    const other = otherEnd(op, slugSelf)
    const [label, slug] = [other.slice(0, other.indexOf(':')), other.slice(other.indexOf(':') + 1)]
    const target = at.get(other)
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
    const { from, to, order, ...rest } = op.op === 'add-edge' ? op.props ?? {} : {}
    const fields = {
      ...rest,
      // The rank history holds its period as `from`/`to`; an event's dates are the event's own.
      ...(list === 'ranks' && op.op === 'add-edge' ? { startDate: from, endDate: to } : {}),
      ...(list === 'operations' || list === 'incidents' ? { startDate: target?.startDate ?? null, endDate: target?.endDate ?? null } : {}),
    } as LinkChange['fields']
    delete (fields as Record<string, unknown>).sourceRef
    const action = op.op === 'remove-edge' ? 'remove' : op.was ? 'change' : 'add'
    // A person's stays name a place, whose slug alone could be a location or a station; a place's name a person.
    const targetSlug = list === 'stays' && label !== 'Person' ? `${label.toLowerCase()}:${slug}` : slug
    const moved = action === 'change' && order !== undefined && order !== op.was?.order
    const place = moved && typeof op.was?.order === 'number' ? `plass ${op.was.order}` : null
    const published = [place, wasText(named(op.was))].filter(Boolean).join(', ') || null
    changes.push({ ...stamped(op), at: list, target: op.edgeId ?? targetSlug, action, label: name, published })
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
  // The row a note is on: the link's id, else the page at the other end of it.
  const noteKey = (o: (typeof noteOps)[number]) => {
    if (o.note === 'stay' || o.note === 'rank') return o.target
    const ref = o.owner ?? o.target
    return ref.slice(ref.indexOf(':') + 1)
  }
  const noteSlug = (o: (typeof noteOps)[number]) => o.owner ? o.owner.slice(o.owner.indexOf(':') + 1) : entity.slug
  const notes: NoteChange[] = noteOps.map(o => ({
    list: NOTE_LISTS[entity.kind]![o.note]!,
    key:  noteKey(o),
    sections: sourced(o.sections),
  }))

  for (const o of noteOps) {
    const published = await readNote(env, noteSlug(o), o.note, o.target)
    changes.push({
      ...stamped(o), at: NOTE_LISTS[entity.kind]![o.note]!, target: noteKey(o),
      action: !o.sections.length ? 'remove' : published.length ? 'change' : 'add',
      label: 'Beskrivelse', published: published.map(x => textOf(x.content ?? '[]')).join('\n') || null,
    })
  }
  for (const [field, c] of Object.entries(props)) {
    // A station's category and sources are stored as keys and ids: the editor knows them by their names.
    const published = field === 'category' && isStationCategory(c.from) ? STATION_CATEGORY_LABEL[c.from]
      : field === 'type' && entity.kind === 'equipment' && typeof c.from === 'string' ? EQUIPMENT_TYPE_LABEL[c.from] ?? c.from
      : field === 'sourceRefs' ? await sourceNames(env, c.from) : asText(c.from)
    const label = entity.kind === 'station' && field === 'type' ? 'Funksjon' : FIELD_LABELS[field] ?? field
    changes.push({ key: `prop:${field}`, by: by(copy, `prop:${field}`), at: 'field', target: field, action: 'change', label, published })
  }
  const renamed = ops.find((o): o is Extract<BundleOp, { op: 'set-names' }> => o.op === 'set-names')
  if (renamed) {
    const published = await readNames(env, entity.slug)
    changes.push({
      ...stamped(renamed), at: 'names', action: 'change', label: 'Andre navn',
      published: published.map(n => n.value).join(', ') || null,
    })
  }
  for (const op of ops) {
    if (op.op !== 'set-description' && op.op !== 'remove-description') continue
    const published = live.find(x => x.order === op.order)
    changes.push({
      ...stamped(op), at: 'description', action: op.op === 'remove-description' ? 'remove' : published ? 'change' : 'add',
      label: `Del ${op.order}`, published: published ? textOf(published.content) : null,
    })
  }

  const crew = await crewView(env, ops)
  for (const op of ops) {
    if (op.op !== 'set-crew') continue
    const slug = op.transport.slice(op.transport.indexOf(':') + 1)
    changes.push({ ...stamped(op), at: 'transport', target: slug, action: 'change', label: 'Mannskap', published: await crewText(env, entity.slug, slug) })
  }

  // Publishing makes a ranked person a soldier (entity-working.ts): shown now, and undone with the rank.
  const ranked = edges.find(o => o.type === 'RANK' && o.op === 'add-edge')
  const soldier = !!ranked && !props.type && entity.props.type_sourceRef !== 'admin-edit' && entity.props.type !== 'soldier'
  if (soldier) changes.push({ key: 'rank', by: stamped(ranked).by, at: 'field', target: 'type', action: 'change', label: 'Type', published: asText(entity.props.type) })

  // An ordered list that changed is sent in its new order, as publishing would leave it.
  const order: Partial<Record<RelationList, string[]>> = {}
  for (const name of Object.keys(RELATION_GROUPS) as GroupName[]) {
    const group = RELATION_GROUPS[name]
    if (group.kind !== entity.kind || !('ordered' in group) || !onSelf(name, slugSelf)) continue
    const mine = edges.filter(o => inGroup(name, o, slugSelf))
    if (!mine.length) continue
    const rows = new Map((await liveLinks(env, entity, name)).map(l => [l.slug, { order: l.props.order, start: l.props.startDate, name: l.name }]))
    for (const op of mine) {
      const ref = otherEnd(op, slugSelf)
      const slug = ref.slice(ref.indexOf(':') + 1)
      if (op.op === 'remove-edge') rows.delete(slug)
      else rows.set(slug, { order: op.props?.order, start: op.props?.startDate, name: at.get(ref)?.name ?? slug })
    }
    const place = (v: unknown) => typeof v === 'number' ? v : 999
    const text = (v: unknown) => typeof v === 'string' ? v : '\uffff'
    order[listOf(name) as RelationList] = [...rows]
      .sort(([, a], [, b]) => place(a.order) - place(b.order) || text(a.start).localeCompare(text(b.start)) || text(a.name).localeCompare(text(b.name)))
      .map(([slug]) => slug)
  }

  return {
    etag,
    // A draft has no published version to differ from.
    changes: entity.props.state === 'draft' ? [] : changes,
    pending: hasChanges(copy),
    // Never published (#542): there is nothing to discard to.
    stub: isStub(entity.props),
    editors: copy.editors,
    stamps: copy.stamps ?? {},
    props: soldier ? { ...props, type: { from: entity.props.type ?? null, to: 'soldier' } } : props,
    sections: described ? sourced([...byOrder.values()]) : null,
    links,
    notes,
    knownRank,
    order,
    names: renamed?.names ?? null,
    crew,
  }
}
