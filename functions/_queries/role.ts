/** Role queries: the Role vocabulary (useRoles, docs/ROLES.md). A Role has no draft state; a cited Source does. */

import { defineQueries, visible } from './define.ts'

export const roleQueries = defineQueries('role', {
  all: {
    access: 'public',
    params: {},
    cypher: `
      MATCH (r:Role)
      OPTIONAL MATCH (r)-[:HAS_CONTENT]->(d:Description)
      OPTIONAL MATCH (d)-[:CITES|SOURCED_FROM]->(s:Source)
      WHERE ${visible('s')}
      WITH r, d, collect(DISTINCT s.id) AS ids
      ORDER BY coalesce(d.order, 1)
      WITH r, [x IN collect(d.content) WHERE x IS NOT NULL] AS sections,
           reduce(acc = [], l IN collect(ids) | acc + l) AS allIds
      RETURN r.key AS key, r.name AS name, r.scopes AS scopes, r.attended AS attended, sections,
             reduce(acc = [], i IN allIds | CASE WHEN i IN acc THEN acc ELSE acc + i END) AS sourceIds`,
  },
})
