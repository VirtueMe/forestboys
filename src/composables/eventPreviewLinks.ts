/**
 * The links an event would have after its bundle is accepted (#468).
 *
 * Pure: the caller gives the live links and the bundle's entries. A link of an event is not always in the event's own
 * entry — the people on it and the operation it is part of own their edges — so every pending entry is read. The result
 * is a separate set of lists: the relation arrays the editors save from are never touched.
 */
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
import type { BundleOp, EntityPayload, EntityStatus } from './useProposalBundle.ts'
import { parseNodeRef } from '../../functions/_lib/entity-ref.ts'

export const EVENT_LINK_SLOTS = [
  'parent', 'fromLocation', 'toLocation', 'atLocation', 'fromStation', 'toStation', 'atStation',
  'transport', 'org', 'unit', 'district', 'person', 'subOperation', 'subIncident', 'other',
] as const
export type EventLinkSlot = typeof EVENT_LINK_SLOTS[number]
export type EventLinks = Record<EventLinkSlot, RelationEntry[]>

export function emptyEventLinks(): EventLinks {
  return Object.fromEntries(EVENT_LINK_SLOTS.map(s => [s, [] as RelationEntry[]])) as EventLinks
}

export interface PreviewBundleEntry { status: EntityStatus; payload: EntityPayload }

interface Edge { type: string; from: string; to: string; props: Record<string, unknown>; remove: boolean }

/** Where an edge belongs on the page of `entityId`; null when it does not touch it. */
function place(edge: Edge, entityId: string): { slot: EventLinkSlot; other: string } | null {
  const out = edge.from === entityId
  if (!out && edge.to !== entityId) return null
  const other = out ? edge.to : edge.from
  const kind  = parseNodeRef(other)?.kind
  if (!kind) return null
  const at = (slot: EventLinkSlot) => ({ slot, other })
  const isEvent = kind === 'Operation' || kind === 'Incident'

  if (out) {
    if (edge.type === 'FROM'            && kind === 'Location')     return at('fromLocation')
    if (edge.type === 'TO'              && kind === 'Location')     return at('toLocation')
    if (edge.type === 'AT'              && kind === 'Location')     return at('atLocation')
    if (edge.type === 'FROM_STATION'    && kind === 'Station')      return at('fromStation')
    if (edge.type === 'TO_STATION'      && kind === 'Station')      return at('toStation')
    if (edge.type === 'AT_STATION'      && kind === 'Station')      return at('atStation')
    if (edge.type === 'USED'            && kind === 'Transport')    return at('transport')
    if (edge.type === 'ORCHESTRATED_BY' && kind === 'Organization') return at('org')
    if (edge.type === 'IN_DISTRICT'     && kind === 'Unit')         return at('district')
    // A removal names no properties, so `kind` is only asked of an edge being added.
    if (edge.type === 'RELATED_TO' && isEvent && (edge.remove || edge.props.kind === 'contains')) {
      return at(kind === 'Operation' ? 'subOperation' : 'subIncident')
    }
  } else {
    if ((edge.type === 'PARTICIPATED_IN' || edge.type === 'INVOLVED_IN') && kind === 'Person') return at('person')
    if (edge.type === 'PARTICIPATED_IN' && kind === 'Unit') return at('unit')
    if (edge.type === 'RELATED_TO' && isEvent && (edge.remove || edge.props.kind === 'contains')) return at('parent')
  }
  return at('other')
}

function edgesOf(payload: EntityPayload): Edge[] {
  const edges: Edge[] = []
  for (const op of payload.ops) {
    if (op.op === 'create-entity') {
      for (const e of op.edges ?? []) edges.push({ type: e.type, from: payload.entityId, to: e.to, props: e.props ?? {}, remove: false })
    } else if (op.op === 'add-edge') {
      edges.push({ type: op.type, from: op.from, to: op.to, props: op.props ?? {}, remove: false })
    } else if (op.op === 'remove-edge') {
      edges.push({ type: op.type, from: op.from, to: op.to, props: {}, remove: true })
    }
  }
  return edges
}

/**
 * The entries whose edges count: the previewed one whatever its status (the preview is of its proposal), the others
 * only while they wait — an accepted one is in the graph already, a denied one will never be.
 */
function counted(entries: PreviewBundleEntry[], entityId: string): EntityPayload[] {
  return entries.filter(e => e.payload.entityId === entityId || e.status === 'pending').map(e => e.payload)
}

/** What each entity of the bundle that is still to be created will be called. */
export function createdNames(entries: PreviewBundleEntry[], entityId: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const payload of counted(entries, entityId)) {
    const create = payload.ops.find((o): o is Extract<BundleOp, { op: 'create-entity' }> => o.op === 'create-entity')
    if (!create) continue
    const p = create.props
    const name = [p.codeName, p.canonicalName, p.title, p.name].find(v => typeof v === 'string' && v)
    names.set(payload.entityId, (name as string | undefined) ?? create.slug)
  }
  return names
}

/** The refs the bundle's edges link this event to — what has to be looked up in the graph. */
export function linkedRefs(entries: PreviewBundleEntry[], entityId: string): string[] {
  const refs = new Set<string>()
  for (const payload of counted(entries, entityId)) {
    for (const edge of edgesOf(payload)) {
      const found = place(edge, entityId)
      if (found) refs.add(found.other)
    }
  }
  return [...refs]
}

export function mergeEventLinks(opts: {
  entityId:   string
  bundleId:   string
  live:       EventLinks
  entries:    PreviewBundleEntry[]
  /** Names of the linked entities that are in the graph, by ref. */
  graphNames: Map<string, string>
}): EventLinks {
  const { entityId, bundleId, live, entries, graphNames } = opts
  const links = emptyEventLinks()
  for (const slot of EVENT_LINK_SLOTS) links[slot] = live[slot].map(e => ({ ...e }))

  const created = createdNames(entries, entityId)
  const edges   = counted(entries, entityId).flatMap(edgesOf)

  for (const edge of edges) {
    const found = place(edge, entityId)
    if (!found) continue
    const { slot, other } = found
    // «Other» mixes edge types and kinds, so a row there is told apart by both; elsewhere the slot says them.
    const same = (e: RelationEntry) => (slot === 'other'
      ? e.linkType === edge.type && e.targetRef === other
      : e.targetSlug === parseNodeRef(other)!.key)
    const proposed = (): RelationEntry => ({ ...row(other), linkType: slot === 'other' ? edge.type : undefined })

    if (edge.remove) {
      const hits = links[slot].filter(same)
      for (const hit of hits) hit.pendingRemoval = true
      // «Other» links are not read from the graph: the removal is the only thing there is to show.
      if (!hits.length && slot === 'other') links.other.push({ ...proposed(), pendingRemoval: true })
      continue
    }
    // Added again after a removal (to change what the edge says): the link will be there, as the bundle writes it.
    if (links[slot].some(e => same(e) && !e.pendingRemoval)) continue
    links[slot] = links[slot].filter(e => !same(e))
    links[slot].push({
      ...proposed(),
      role:  typeof edge.props.role === 'string' ? edge.props.role : null,
      order: typeof edge.props.order === 'number' ? edge.props.order : null,
      pendingFromBundle: bundleId,
    })
  }

  // The transport list is ordered by hand: a proposed row with a position goes there.
  const placed = links.transport.filter(e => e.pendingFromBundle && e.order != null)
  if (placed.length) {
    const list = links.transport.filter(e => !placed.includes(e))
    for (const e of [...placed].sort((a, b) => a.order! - b.order!)) {
      list.splice(Math.max(0, e.order! - 1), 0, e)
    }
    links.transport = list
  }

  return links

  /** A row for a proposed link, named from the graph, else from the bundle; else the link has nowhere to go. */
  function row(ref: string): RelationEntry {
    const slug     = parseNodeRef(ref)!.key
    const inGraph  = graphNames.get(ref)
    const inBundle = created.get(ref)
    return {
      targetSlug: slug,
      targetRef:  ref,
      targetName: inGraph ?? inBundle ?? slug,
      startDate: null, endDate: null, sections: [], hasDescription: false,
      targetState: inGraph !== undefined ? null : inBundle !== undefined ? 'new' : 'missing',
    }
  }
}
