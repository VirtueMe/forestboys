/**
 * Crew role against transport kind (#458). A crew Role lists the kinds it fits
 * (`Role.kinds`); a Transport has a `kind`. A role without kinds, or a transport
 * without a kind, is not restricted — see `roleFits`.
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { roleFits, isTransportKind, TRANSPORT_KIND_LABEL } from '../../src/utils/transportKind.ts'

/**
 * The first of `roles` that does not fit the transport, as a message for the
 * editor, or null when all fit (or the transport has no kind). One query.
 */
export async function findMisfitRole(
  env:           Neo4jEnv,
  transportSlug: string,
  roles:         unknown[],
  /** The kind to check against, where one is saved and not published yet (#626); the graph's when left out. */
  saved?:        unknown,
): Promise<string | null> {
  const keys = [...new Set(roles.filter((r): r is string => typeof r === 'string' && r !== ''))]
  if (!keys.length) return null

  const [t] = await runCypher<{ kind: string | null }>(env,
    `MATCH (t:Transport {slug: $slug}) RETURN t.kind AS kind`, { slug: transportSlug }, 'Read')
  const kind = saved === undefined ? t?.kind : saved
  if (!t || !isTransportKind(kind)) return null

  const rows = await runCypher<{ key: string; name: string; kinds: string[] }>(env,
    `MATCH (r:Role) WHERE r.key IN $keys RETURN r.key AS key, r.name AS name, coalesce(r.kinds, []) AS kinds`,
    { keys }, 'Read')
  const bad = keys.map(k => rows.find(r => r.key === k)).find(r => r && !roleFits(r.kinds, kind))
  return bad
    ? `Rollen «${bad.name}» passer ikke for ${TRANSPORT_KIND_LABEL[kind].toLowerCase()}`
    : null
}
