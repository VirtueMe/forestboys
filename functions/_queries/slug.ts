/**
 * Slug checks: «is this slug taken?» for the editors that choose one. Editor only, and an editor sees drafts too, so a
 * draft holds its slug. One query per kind: the label is fixed here, never sent. Event and Outline also count the old
 * address of another page (#96); `own` is the slug the page has now, so its own alias does not block it.
 *
 * `slug.resolve` is the public one: a link names a page by slug, and a visitor is sent to it. The kinds are fixed here
 * (the same as `KIND_ROUTES` in `src/utils/slugResolver.ts`), and a draft, or an old address that leads to a draft,
 * names nothing to a visitor.
 */

import { defineQueries, visible, type QueryDef } from './define.ts'

export const RESOLVE_LABELS = ['Operation', 'Incident', 'Person', 'Location', 'Transport', 'Station', 'Outline', 'Organization', 'EquipmentType', 'Unit']
const RESOLVE_KINDS = RESOLVE_LABELS.map(l => `n:\`${l}\``).join(' OR ')

/** The slug as the database spells it, hyphens and the like removed, to compare with the keys. */
const FLAT = "toLower(replace(replace(replace(replace(replace(n.slug, '-', ''), ' ', ''), '_', ''), '.', ''), '/', ''))"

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
  // The page an old address leads to; none when that page is a draft, so an old address does not name one to a visitor.
  aliasTarget: {
    access: 'public',
    params: { route: 'string', slug: 'string' },
    cypher: `
      MATCH (:SlugAlias {route: $route, slug: $slug})-[:ALIAS_OF]->(n) WHERE ${visible('n')}
      RETURN n.slug AS slug LIMIT 1`,
  },
  // `exact` is the slug as written, `keys` its spellings (zeroVariants: 4 parts, 4 zero counts each, at most 64).
  // The second part: a former slug of a renamed page leads to the page it has now (#96).
  resolve: {
    access: 'public',
    params: { exact: 'string', keys: { list: 'string', max: 64 } },
    cypher: `
      MATCH (n) WHERE n.slug IS NOT NULL AND (${RESOLVE_KINDS})
        AND (n.slug = $exact OR ${FLAT} IN $keys) AND ${visible('n')}
      RETURN labels(n)[0] AS label, n.slug AS slug, null AS target
      LIMIT 40
      UNION
      MATCH (a:SlugAlias)-[:ALIAS_OF]->(n) WHERE a.slug = $exact AND ${visible('n')}
      RETURN labels(n)[0] AS label, a.slug AS slug, n.slug AS target
      LIMIT 10`,
  },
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
