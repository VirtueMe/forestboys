/**
 * The publication state of an entity (#372, docs/SCHEMA.md «Publication state»): `draft` is seen by editors and admins
 * only, `published` by everyone. A node without `state` counts as published.
 *
 * The kinds are the entities that have a page of their own. Their parts (Description, Name, CrewAssignment, edges, …)
 * follow their owner and carry no state of this kind: `state` on an edge or on a CrewAssignment says how sure the
 * archive is (`candidate`, `verified`), which is something else.
 */

export const ENTITY_STATES = ['draft', 'published'] as const
export type EntityState = (typeof ENTITY_STATES)[number]

export const ENTITY_STATE_KINDS = [
  'Person', 'Organization', 'Unit', 'Operation', 'Incident', 'Location', 'Station', 'Transport',
  'EquipmentType', 'Source', 'Outline', 'Article',
] as const
export type EntityStateKind = (typeof ENTITY_STATE_KINDS)[number]

export function isEntityStateKind(kind: unknown): kind is EntityStateKind {
  return (ENTITY_STATE_KINDS as readonly unknown[]).includes(kind)
}

export function isEntityState(v: unknown): v is EntityState {
  return v === 'draft' || v === 'published'
}
