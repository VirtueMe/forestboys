/** Registre queries: the lists of /registre, one per category (RegistreView). A draft entity is not listed to a visitor. */

import { UNIT_NAMES, defineQueries, visible, type QueryDef, EVENT_NAMES, TRANSPORT_NAMES, EQUIPMENT_NAMES, ORGANIZATION_NAMES, OUTLINE_NAMES } from './define.ts'

function list(cypher: string, more: Pick<QueryDef, 'workingNames'> = {}): QueryDef {
  return { access: 'public', params: {}, cypher, ...more }
}

export const registreQueries = defineQueries('registre', {
  // Top-level organizations and units only.
  organizations: list(`
      MATCH (o:Organization)
      WHERE NOT (o)-[:PART_OF]->(:Organization) AND ${visible('o')}
      RETURN o.canonicalName AS name, o.slug AS slug, o.color AS color, coalesce(o.state, 'published') AS state
      ORDER BY name`, { workingNames: { ...ORGANIZATION_NAMES, sort: true } }),
  units: list(`
      MATCH (u:Unit)
      WHERE NOT (u)-[:PART_OF]->(:Unit) AND ${visible('u')}
      RETURN u.canonicalName AS name, u.slug AS slug, coalesce(u.state, 'published') AS state
      ORDER BY name`, { workingNames: UNIT_NAMES }),
  stations: list(`
      MATCH (s:Station)
      WHERE ${visible('s')}
      RETURN s.canonicalName AS name, s.slug AS slug, coalesce(s.state, 'published') AS state,
             [(s)-[:HAS_NAME]->(n:Name) | n.value] AS aliases
      ORDER BY name`, { workingNames: { kind: 'station', slug: 'slug', name: 'name' } }),
  locations: list(`
      MATCH (l:Location)
      WHERE ${visible('l')}
      RETURN l.canonicalName AS name, l.slug AS slug, coalesce(l.state, 'published') AS state
      ORDER BY name`, { workingNames: { kind: 'location', slug: 'slug', name: 'name' } }),
  people: list(`
      MATCH (p:Person)
      WHERE ${visible('p')}
      RETURN p.canonicalName AS name, p.slug AS slug, coalesce(p.state, 'published') AS state
      ORDER BY name`, { workingNames: { slug: 'slug', name: 'name' } }),
  transport: list(`
      MATCH (t:Transport)
      WHERE ${visible('t')}
      RETURN t.canonicalName AS name, t.slug AS slug, coalesce(t.state, 'published') AS state
      ORDER BY name`, { workingNames: { ...TRANSPORT_NAMES, sort: true } }),
  // The four outline-descended types under «Informasjon», and the outlines themselves.
  articles: list(`
      MATCH (a:Article)
      WHERE ${visible('a')}
      RETURN a.title AS name, a.slug AS slug, coalesce(a.state, 'published') AS state ORDER BY name`),
  operations: list(`
      MATCH (op:Operation)
      WHERE ${visible('op')}
      RETURN op.codeName AS name, op.slug AS slug, coalesce(op.state, 'published') AS state ORDER BY name`, { workingNames: { ...EVENT_NAMES, sort: true } }),
  equipment: list(`
      MATCH (e:EquipmentType)
      WHERE ${visible('e')}
      RETURN e.canonicalName AS name, e.slug AS slug, coalesce(e.state, 'published') AS state ORDER BY name`, { workingNames: { ...EQUIPMENT_NAMES, sort: true } }),
  // Only substantive citations: skip photograph, artifact and migration-origin Sources.
  sources: list(`
      MATCH (src:Source)
      WHERE src.type IN ['book','report','newspaper','archive','interview','manual','document','correspondence','rank-table']
        AND ${visible('src')}
      RETURN src.title AS name, src.id AS slug, coalesce(src.state, 'published') AS state ORDER BY name`),
  outlines: list(`
      MATCH (o:Outline)
      WHERE ${visible('o')}
      RETURN coalesce(o.canonicalName, o.title) AS name, o.slug AS slug, coalesce(o.state, 'published') AS state
      ORDER BY name`, { workingNames: { ...OUTLINE_NAMES, sort: true } }),
})
