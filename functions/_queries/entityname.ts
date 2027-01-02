/**
 * The names of entities a proposal bundle points at (EntityPreviewPanel and the event preview), for an admin reviewing
 * it; an event's code name comes first, as on the event pages. One query per
 * kind: the label is fixed here, never sent. Editor only, so the draft an editor proposed to link to is found too.
 */

import { defineQueries, type QueryDef, type WorkingNames, EVENT_NAMES, TRANSPORT_NAMES, EQUIPMENT_NAMES, ORGANIZATION_NAMES, OUTLINE_NAMES } from './define.ts'

const KINDS: Record<string, { label: string; key: string }> = {
  person:       { label: 'Person',        key: 'slug' },
  unit:         { label: 'Unit',          key: 'slug' },
  organization: { label: 'Organization',  key: 'slug' },
  station:      { label: 'Station',       key: 'slug' },
  transport:    { label: 'Transport',     key: 'slug' },
  operation:    { label: 'Operation',     key: 'slug' },
  incident:     { label: 'Incident',      key: 'slug' },
  location:     { label: 'Location',      key: 'slug' },
  outline:      { label: 'Outline',       key: 'slug' },
  equipment:    { label: 'EquipmentType', key: 'slug' },
  article:      { label: 'Article',       key: 'slug' },
  source:       { label: 'Source',        key: 'id' },
}

const WORKING: Record<string, WorkingNames> = { operation: EVENT_NAMES, incident: EVENT_NAMES, transport: TRANSPORT_NAMES, equipment: EQUIPMENT_NAMES, organization: ORGANIZATION_NAMES, outline: OUTLINE_NAMES }

const defs: Record<string, QueryDef> = {}
for (const [what, { label, key }] of Object.entries(KINDS)) {
  defs[what] = {
    access: 'editor',
    ...(WORKING[what] ? { workingNames: WORKING[what] } : {}),
    params: { slugs: { list: 'string', max: 200 } },
    cypher: `
      MATCH (n:\`${label}\`) WHERE n.${key} IN $slugs
      RETURN n.${key} AS slug, coalesce(n.codeName, n.canonicalName, n.title, n.name) AS name`,
  }
}

export const entitynameQueries = defineQueries('entityname', defs)
