/**
 * Picker queries: the lists an editor chooses a target from in a relation editor (`RelationStrategy.fetchTargets`).
 * Editor only, so they never become part of the public surface, and an editor sees drafts too (the server sets
 * `$drafts`), which is why none of them filters. A visitor's browser does not ask for them (`forEditors`).
 */

import { UNIT_NAMES, defineQueries, type QueryDef, EVENT_NAMES, TRANSPORT_NAMES, EQUIPMENT_NAMES, ORGANIZATION_NAMES } from './define.ts'

function picker(cypher: string, more: Pick<QueryDef, 'workingNames'> = {}): QueryDef {
  return { access: 'editor', params: {}, cypher, ...more }
}

const PERSON_NAME = "p.canonicalName + CASE WHEN p.birthYear IS NOT NULL THEN ' (' + toString(p.birthYear) + ')' ELSE '' END"

export const pickerQueries = defineQueries('picker', {
  persons: picker(`
      MATCH (p:Person)
      RETURN p.slug AS slug, ${PERSON_NAME} AS name, p.birthYear AS birthYear
      ORDER BY p.canonicalName`, { workingNames: { slug: 'slug', name: 'name', year: 'birthYear', sort: true } }),
  units: picker(`
      MATCH (u:Unit)
      RETURN u.slug AS slug, u.canonicalName AS name
      ORDER BY name`, { workingNames: { ...UNIT_NAMES, sort: true } }),
  // A person's membership is in a unit that is not a course; attendance is in a course.
  membershipUnits: picker(`
      MATCH (u:Unit)
      WHERE coalesce(u.type, '') <> 'course'
      RETURN u.slug AS slug, u.canonicalName AS name
      ORDER BY u.canonicalName`, { workingNames: { ...UNIT_NAMES, sort: true } }),
  courses: picker(`
      MATCH (u:Unit {type: 'course'})
      RETURN u.slug AS slug, u.canonicalName AS name
      ORDER BY u.canonicalName`, { workingNames: { ...UNIT_NAMES, sort: true } }),
  incidents: picker(`
      MATCH (i:Incident)
      RETURN i.slug AS slug,
             i.title + CASE WHEN i.date IS NOT NULL THEN ' · ' + i.date ELSE '' END AS name, i.date AS date
      ORDER BY i.date DESC, i.title`, { workingNames: { ...EVENT_NAMES, date: 'date' } }),
  operations: picker(`
      MATCH (op:Operation)
      RETURN op.slug AS slug, op.codeName AS name
      ORDER BY op.codeName`, { workingNames: { ...EVENT_NAMES, sort: true } }),
  organizations: picker(`
      MATCH (o:Organization)
      RETURN o.slug AS slug, o.canonicalName AS name
      ORDER BY o.canonicalName`, { workingNames: { ...ORGANIZATION_NAMES, sort: true } }),
  locations: picker(`
      MATCH (l:Location)
      RETURN l.slug AS slug, coalesce(l.canonicalName, l.title) AS name
      ORDER BY name`, { workingNames: { kind: 'location', slug: 'slug', name: 'name', sort: true } }),
  stations: picker(`
      MATCH (s:Station)
      RETURN s.slug AS slug, coalesce(s.canonicalName, s.title) AS name,
             [(s)-[:HAS_NAME]->(n:Name) | n.value] AS aliases
      ORDER BY name`, { workingNames: { kind: 'station', slug: 'slug', name: 'name', sort: true } }),
  // Locations and Stations share some slugs, so a place's slug is `<kind>:<slug>` here.
  places: picker(`
      MATCH (pl) WHERE pl:Location OR pl:Station
      RETURN CASE WHEN pl:Station THEN 'station:' ELSE 'location:' END + pl.slug AS slug,
             coalesce(pl.canonicalName, pl.title)
               + CASE WHEN pl:Station THEN ' (stasjon)' ELSE '' END AS name,
             [(pl)-[:HAS_NAME]->(n:Name) | n.value] AS aliases
      ORDER BY name`, { workingNames: [
        { kind: 'location', slug: 'slug', name: 'name', prefix: 'location:', sort: true },
        { kind: 'station', slug: 'slug', name: 'name', prefix: 'station:', suffix: ' (stasjon)', sort: true },
      ] }),
  transport: picker(`
      MATCH (t:Transport)
      RETURN t.slug AS slug, coalesce(t.canonicalName, t.name) AS name
      ORDER BY name`, { workingNames: { ...TRANSPORT_NAMES, sort: true } }),
  equipment: picker(`
      MATCH (e:EquipmentType) WHERE e.slug IS NOT NULL
      RETURN e.slug AS slug, trim(e.canonicalName) AS name
      ORDER BY name`, { workingNames: { ...EQUIPMENT_NAMES, sort: true } }),
  // The «@» of the text editor: people whose name contains what was typed (the editor sends at least two letters).
  personSearch: { access: 'editor', params: { q: 'string' }, workingNames: { slug: 'slug', name: 'name', search: { param: 'q', limit: 12 } }, cypher: `
      MATCH (p:Person)
      WHERE toLower(p.canonicalName) CONTAINS toLower($q)
      RETURN p.slug AS slug, p.canonicalName AS name
      ORDER BY p.canonicalName
      LIMIT 12` },
  ranks: picker(`
      MATCH (r:Rank)
      RETURN r.slug AS slug, r.canonicalName AS name
      ORDER BY r.tier, r.canonicalName`),
})
