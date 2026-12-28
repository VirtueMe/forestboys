/**
 * The trash of deleted entities (#519): what a snapshot holds, where it lives and what a listing says about it. Pure, shared by
 * the endpoints (functions/_lib/trash.ts) and the admin page. docs/TRASH.md.
 *
 * A delete writes ONE object, `deleted/<kind>/<slug>/<at>.json`, before the graph is touched. The object holds every node the
 * delete removes and every relationship that touched one of them, each end named by its key, so a restore can put it all back
 * without a copy of the graph around it. The photos are not copied: a photo is a `Source`, and the files stay where they are.
 * The listing reads the object's custom metadata (`TrashSummary`), never a body.
 */

import type { WorkingCopy } from './workingCopy.ts'

export const TRASH_PREFIX = 'deleted/'

/** A compact UTC stamp that sorts and is safe in a URL: `20261220T181500Z`. */
export const stampOf = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
export const stampToIso = (at: string) => `${at.slice(0, 4)}-${at.slice(4, 6)}-${at.slice(6, 8)}T${at.slice(9, 11)}:${at.slice(11, 13)}:${at.slice(13, 15)}Z`

export const trashKey = (kind: string, slug: string, at: string) => `${TRASH_PREFIX}${kind}/${slug}/${at}.json`
export const TRASH_KEY_RE = /^deleted\/([a-z]+)\/([a-z0-9-]+)\/(\d{8}T\d{6}Z)\.json$/

/** The one property that names a node when a relationship has to find it again. */
export type KeyProp = 'slug' | 'id' | 'key'
export const KEY_PROPS: readonly KeyProp[] = ['slug', 'id', 'key']

/** How a relationship names the node at one end. `tmp` is a stand-in for a node that has no key of its own (a `Name`, a `SlugAlias`): restore tags it while it works. */
export type NodeRef =
  | { labels: string[]; prop: KeyProp; value: string }
  | { labels: string[]; tmp: string }

export interface SnapshotNode {
  labels: string[]
  props:  Record<string, unknown>
  ref:    NodeRef
}

export interface SnapshotRel {
  type:  string
  props: Record<string, unknown>
  from:  NodeRef
  to:    NodeRef
  /** The end that is not part of the deleted set: restore finds it in the graph, and reports it when it is gone. */
  external: 'from' | 'to' | null
}

export interface TrashSnapshot {
  version:   1
  /** The URL kind (`person`, `event`, …) and the label of the node. */
  kind:      string
  label:     string
  slug:      string
  name:      string
  at:        string
  deletedAt: string
  deletedBy: string
  deletedById?: string
  sanityId:  string | null
  /** The entity first, then everything it owned. */
  nodes:     SnapshotNode[]
  rels:      SnapshotRel[]
  /** Edits that were saved and not published when the page was deleted (#611): a restore brings them back. */
  working?:  WorkingCopy
}

/** What a listing of the trash knows about an entity (the object's custom metadata): enough for a row. */
export interface TrashSummary {
  kind:        string
  label:       string
  slug:        string
  at:          string
  name:        string
  deletedAt:   string
  deletedBy:   string
  deletedById?: string
  descriptions: number
  relations:    number
  images:       number
  crew:         number
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** R2 keeps about 2 KB of custom metadata per object: names are cut, the rest is short by nature. */
export function toMetadata(s: TrashSummary): Record<string, string> {
  return {
    kind: s.kind, label: s.label, slug: s.slug, at: s.at,
    name: cut(s.name, 200), deletedAt: s.deletedAt, deletedBy: cut(s.deletedBy, 80),
    ...(s.deletedById ? { deletedById: cut(s.deletedById, 80) } : {}),
    counts: [s.descriptions, s.relations, s.images, s.crew].join(','),
  }
}

export function fromMetadata(m: Record<string, string> | undefined): TrashSummary | null {
  if (!m?.kind || !m.slug || !m.at || !m.deletedAt) return null
  const [descriptions, relations, images, crew] = (m.counts ?? '').split(',').map(n => Number(n) || 0)
  return {
    kind: m.kind, label: m.label ?? '', slug: m.slug, at: m.at, name: m.name ?? m.slug,
    deletedAt: m.deletedAt, deletedBy: m.deletedBy ?? '',
    ...(m.deletedById ? { deletedById: m.deletedById } : {}),
    descriptions: descriptions ?? 0, relations: relations ?? 0, images: images ?? 0, crew: crew ?? 0,
  }
}

export function summaryOf(s: TrashSnapshot): TrashSummary {
  const count = (label: string) => s.nodes.filter(n => n.labels.includes(label)).length
  return {
    kind: s.kind, label: s.label, slug: s.slug, at: s.at, name: s.name, deletedAt: s.deletedAt, deletedBy: s.deletedBy,
    ...(s.deletedById ? { deletedById: s.deletedById } : {}),
    descriptions: count('Description'),
    relations:    s.rels.filter(r => r.external !== null && r.type !== 'HAS_IMAGE' && !s.nodes.some(n => n.labels.includes('CrewAssignment') && (sameRef(n.ref, r.from) || sameRef(n.ref, r.to)))).length,
    images:       s.rels.filter(r => r.type === 'HAS_IMAGE').length,
    crew:         count('CrewAssignment'),
  }
}

export function sameRef(a: NodeRef, b: NodeRef): boolean {
  if ('tmp' in a || 'tmp' in b) return 'tmp' in a && 'tmp' in b && a.tmp === b.tmp
  return a.prop === b.prop && a.value === b.value && a.labels.join(':') === b.labels.join(':')
}
