/** What the working-copy endpoints share: the headers an editor's page sends, and the answers. */

import { KINDS, findEntity, type Entity, type Seen, type WorkingFailure } from './entity-working.ts'
import type { Neo4jEnv } from './neo4j.ts'
import type { WorkingKind } from '../../src/utils/workingCopy.ts'

export const ETAG_HEADER = 'X-Working-Etag'
/**
 * The page that is saving, by its slug: `X-Working-Person`, `X-Working-Unit`. A note endpoint is used from other pages too,
 * and those write to the graph.
 */
export const pageHeader = (kind: WorkingKind) => `X-Working-${KINDS[kind].label}`
export const PERSON_HEADER = pageHeader('person')
export const UNIT_HEADER = pageHeader('unit')

/** The copy the page was looking at (`Seen`, entity-working.ts). A page that names itself and sends no ETag saw none. */
export const seenEtag = (request: Request): Seen =>
  request.headers.get(ETAG_HEADER) || (Object.keys(KINDS).some(k => request.headers.has(pageHeader(k as WorkingKind))) ? null : undefined)

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

export const failed = ({ status, ...body }: WorkingFailure) => json(body, status)

/** A save on a working copy, answered: the page is found, and what `save` returns is the body. */
export async function onEntity(
  env: Neo4jEnv, kind: WorkingKind, slug: string, save: (entity: Entity) => Promise<object | Response | WorkingFailure>,
): Promise<Response> {
  try {
    const entity = await findEntity(env, kind, slug)
    if (!entity) return json({ error: `Finnes ikke: ${kind} ${slug}` }, 404)
    const out = await save(entity)
    if (out instanceof Response) return out
    return 'error' in out ? failed(out) : json({ ok: true, ...out })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
