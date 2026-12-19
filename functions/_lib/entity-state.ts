/**
 * The publication state of an entity (#373, model in #372): `draft` or `published`, set by an editor or admin.
 * Apart from the route so the real Neo4j can test it. `labels` is never user input: the route maps the
 * URL kind to it from a fixed list.
 */

import { labelExpr } from './entity-images.ts'

export const STATES = ['draft', 'published'] as const
export type EntityState = typeof STATES[number]

/** The URL segment → the label expression. The kinds that have an edit header; the parts of an entity have no state. */
export const STATE_KIND_LABELS: Record<string, string> = {
  person:       labelExpr('Person'),
  unit:         labelExpr('Unit'),
  organization: labelExpr('Organization'),
  station:      labelExpr('Station'),
  transport:    labelExpr('Transport'),
  event:        labelExpr('Operation', 'Incident'),
  location:     labelExpr('Location'),
  equipment:    labelExpr('EquipmentType'),
  outline:      labelExpr('Outline'),
}

/** Every label that carries `state` (docs/SCHEMA.md, Publication state): a link from one of these is a link a visitor sees. */
export const STATE_LABELS: readonly string[] = [
  'Person', 'Organization', 'Unit', 'Operation', 'Incident', 'Location', 'Station', 'Transport',
  'EquipmentType', 'Source', 'Outline', 'Article',
]

export const isEntityState = (v: unknown): v is EntityState => v === 'draft' || v === 'published'

/** Sets the state of the one entity; no row back means there is no such entity. A draft's edits stay as they are. */
export const setStateQuery = (labels: string) => `
  MATCH (e:${labels} {slug: $slug})
  SET e.state = $state
  RETURN e.state AS state
`
