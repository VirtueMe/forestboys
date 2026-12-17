/**
 * Slug checks: «is this slug taken?» for the editors that choose one. Editor only, and an editor sees drafts too, so a
 * draft holds its slug. One query per kind: the label is fixed here, never sent. Event and Outline also count the old
 * address of another page (#96); `own` is the slug the page has now, so its own alias does not block it.
 */

import { defineQueries, type QueryDef } from './define.ts'

function plain(label: string): QueryDef {
  return {
    access: 'editor',
    params: { slug: 'string' },
    cypher: `MATCH (n:\`${label}\` {slug: $slug}) RETURN n.slug AS slug LIMIT 1`,
  }
}

function withAlias(labels: string[], route: string): QueryDef {
  const any = labels.map(l => `n:\`${l}\``).join(' OR ')
  return {
    access: 'editor',
    params: { slug: 'string', own: 'string?' },
    cypher: `
      MATCH (n {slug: $slug}) WHERE ${any} RETURN n.slug AS slug, false AS alias LIMIT 1
      UNION
      MATCH (a:SlugAlias {route: '${route}', slug: $slug})-[:ALIAS_OF]->(t)
      WHERE t.slug <> coalesce($own, '')
      RETURN a.slug AS slug, true AS alias LIMIT 1`,
  }
}

export const slugQueries = defineQueries('slug', {
  person:       plain('Person'),
  unit:         plain('Unit'),
  organization: plain('Organization'),
  location:     plain('Location'),
  station:      plain('Station'),
  transport:    plain('Transport'),
  equipment:    plain('EquipmentType'),
  event:        withAlias(['Incident', 'Operation'], '/events/'),
  outline:      withAlias(['Outline'], '/outlines/'),
})
