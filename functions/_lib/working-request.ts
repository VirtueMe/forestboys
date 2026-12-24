/** What the working-copy endpoints share: the headers an editor's page sends, and the answers. */

import { findPerson, type Person, type WorkingFailure } from './person-working.ts'
import type { Neo4jEnv } from './neo4j.ts'

export const ETAG_HEADER = 'X-Working-Etag'
/** The person whose page is saving. A note endpoint is used from other pages too, and those write to the graph. */
export const PERSON_HEADER = 'X-Working-Person'

/** The copy the page was looking at; null when there was none. */
export const seenEtag = (request: Request): string | null => request.headers.get(ETAG_HEADER) || null

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

export const failed = ({ status, ...body }: WorkingFailure) => json(body, status)

/** A save on a Person's working copy, answered: the person is found, and what `save` returns is the body. */
export async function onPerson(
  env: Neo4jEnv, slug: string, save: (person: Person) => Promise<object | Response | WorkingFailure>,
): Promise<Response> {
  try {
    const person = await findPerson(env, slug)
    if (!person) return json({ error: `Finnes ikke: person ${slug}` }, 404)
    const out = await save(person)
    if (out instanceof Response) return out
    return 'error' in out ? failed(out) : json({ ok: true, ...out })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
