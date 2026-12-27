/**
 * The event editors' saves (#584, #610): to the working copy (header `X-Working-Etag`), and nothing is written to the
 * graph until it is published.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireAdmin } from './require-admin.ts'
import type { Neo4jEnv } from './neo4j.ts'
import { actorOf } from './entity-facade.ts'
import { saveRelations, type GroupName, type Link } from './entity-working-relations.ts'
import { json, onEntity, seenEtag } from './working-request.ts'

export interface EventEnv extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }

/** Save one of an event's lists. `read` takes the links out of the body, or says what is wrong with it. */
export const eventListHandler = (
  list: GroupName, read: (body: Record<string, unknown>, slug: string) => Link[] | string,
): PagesFunction<EventEnv> => async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Record<string, unknown>>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const links = read(body, slug)
  if (typeof links === 'string') return json({ error: links }, 400)

  return onEntity(env, 'event', slug, event => saveRelations(env, env.WORKING, event, seenEtag(request), actorOf(guard), list, links))
}

/** `{ <field>: [{ <key>: slug }] }` as links to pages of `label`. */
export const listOf = (field: string, key: string, label: string) => (body: Record<string, unknown>): Link[] | string => {
  const items = body[field]
  if (!Array.isArray(items)) return `${field} must be an array`
  const slugs = (items as Record<string, unknown>[]).map(i => i?.[key])
  if (!slugs.every((s): s is string => typeof s === 'string' && !!s)) return `Bad ${key}`
  return slugs.map(slug => ({ label, slug }))
}

/** `{ <field>: slug | null }` as the one link of a slot, or none. */
export const slotOf = (field: string, label: string) => (body: Record<string, unknown>): Link[] | string => {
  const slug = body[field]
  if (slug !== null && (typeof slug !== 'string' || !slug)) return `${field} must be a non-empty string or null`
  return slug ? [{ label, slug }] : []
}
