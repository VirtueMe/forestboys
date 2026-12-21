/**
 * The publication state of an entity (#373, model in #372): `draft` or `published`, set by an editor or admin.
 * Apart from the route so the real Neo4j can test it. `labels` is never user input: the route maps the
 * URL kind to it from a fixed list.
 */

import { labelExpr } from './entity-images.ts'

export const STATES = ['draft', 'published'] as const
export type EntityState = typeof STATES[number]

/** The URL segment → the labels of the kind. The kinds that have an edit header; the parts of an entity have no state. */
export const STATE_KIND_NAMES: Record<string, readonly string[]> = {
  person:       ['Person'],
  unit:         ['Unit'],
  organization: ['Organization'],
  station:      ['Station'],
  transport:    ['Transport'],
  event:        ['Operation', 'Incident'],
  location:     ['Location'],
  equipment:    ['EquipmentType'],
  outline:      ['Outline'],
}

/** The same, as the label expression the queries use. */
export const STATE_KIND_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_KIND_NAMES).map(([k, names]) => [k, labelExpr(...names)]))

/** Every label that carries `state` (docs/SCHEMA.md, Publication state): a link from one of these is a link a visitor sees. */
export const STATE_LABELS: readonly string[] = [
  'Person', 'Organization', 'Unit', 'Operation', 'Incident', 'Location', 'Station', 'Transport',
  'EquipmentType', 'Source', 'Outline', 'Article',
]

export const isEntityState = (v: unknown): v is EntityState => v === 'draft' || v === 'published'
