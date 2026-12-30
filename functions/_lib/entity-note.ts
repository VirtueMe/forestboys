/**
 * `PATCH /api/admin/<owner>/:slug/<kind>-note/:target` — replace-all the note sections for one (owner, target) pair:
 *
 *   (<ownerLabel>)-[:<noteEdge>]->(Description)-[:<aboutEdge>]->(<targetLabel>)
 *
 * Body: { sections: [{ order, content, citations?, sourcedFromId? }, ...] }; an empty list clears the note. The endpoints
 * (a person's membership, attendance, incident and operation notes, an organization's member-unit note) differ only in the
 * names below. The write goes through the facade (#198): it is an edit of the owner, and an owner or a target that is not
 * there is a 404 that leaves the old note as it was.
 */

import { requireAdmin } from './require-admin.ts'
import { actorOf, updateEntity } from './entity-facade.ts'
import { SECTION_SOURCES, sectionRows } from './section-statements.ts'
import { parseSections } from './edge-note.ts'
import { saveNote } from './entity-working-relations.ts'
import { onEntity, pageHeader, PERSON_HEADER, UNIT_HEADER, seenEtag } from './working-request.ts'
import type { NoteName } from './bundle-validate.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from './neo4j.ts'

export interface EntityNoteKind {
  /** The entity the note hangs on, and that the note is an edit of. */
  ownerLabel:  string
  noteEdge:    string
  aboutEdge:   string
  targetLabel: string
  /** `membership` → the id `desc:membership:<owner>:<target>:<order>`. */
  idKind:      string
  /** The route parameter holding the target's slug. */
  param:       string
}

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

export const entityNoteHandler = (kind: EntityNoteKind): PagesFunction<Env> => async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const ownerSlug = String(params.slug)
  const target     = String(params[kind.param])
  const body = await request.json().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const sections = parseSections(body)
  if (typeof sections === 'string') return json({ error: sections }, 400)

  // An organization's note about a unit is its own page's (#627).
  if (kind.ownerLabel === 'Organization') {
    return onEntity(env, 'organization', ownerSlug, async (organization) => {
      const out = await saveNote(env, env.WORKING, organization, seenEtag(request), actorOf(guard),
        kind.idKind as NoteName, `${kind.targetLabel}:${target}`, sections)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

  // From the person's own page it is saved to the working copy (#539).
  if (kind.ownerLabel === 'Person' && request.headers.has(PERSON_HEADER)) {
    return onEntity(env, 'person', ownerSlug, async (person) => {
      const out = await saveNote(env, env.WORKING, person, seenEtag(request), actorOf(guard),
        kind.idKind as NoteName, `${kind.targetLabel}:${target}`, sections)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

  // From a unit's page it is saved to the unit's copy (#583): the note is still the person's.
  const unitPage = request.headers.get(UNIT_HEADER)
  if (kind.ownerLabel === 'Person' && kind.targetLabel === 'Unit' && unitPage) {
    if (unitPage !== target) return json({ error: `Notatet gjelder en annen avdeling enn siden: ${target}` }, 400)
    return onEntity(env, 'unit', unitPage, async (unit) => {
      const out = await saveNote(env, env.WORKING, unit, seenEtag(request), actorOf(guard),
        kind.idKind as NoteName, `Unit:${target}`, sections, ownerSlug)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

  // From an event's page it is saved to the event's copy (#584, #610): the note is still the person's.
  const eventPage = request.headers.get(pageHeader('event'))
  if (kind.ownerLabel === 'Person' && (kind.targetLabel === 'Operation' || kind.targetLabel === 'Incident') && eventPage) {
    if (eventPage !== target) return json({ error: `Notatet gjelder en annen hendelse enn siden: ${target}` }, 400)
    return onEntity(env, 'event', eventPage, async (event) => {
      const out = await saveNote(env, env.WORKING, event, seenEtag(request), actorOf(guard),
        kind.idKind as NoteName, `${kind.targetLabel}:${target}`, sections, ownerSlug)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

  const parameters = { ownerSlug, target }
  // DETACH: the note may CITE / be SOURCED_FROM Sources, and a plain DELETE of `d` fails while those edges exist.
  const extra = [{
    statement:  `MATCH (:\`${kind.ownerLabel}\` {slug: $ownerSlug})-[:${kind.noteEdge}]->(d:Description)-[:${kind.aboutEdge}]->(:\`${kind.targetLabel}\` {slug: $target}) DETACH DELETE d`,
    parameters,
  }, ...(sections.length ? [{
    statement: `
      MATCH (p:\`${kind.ownerLabel}\` {slug: $ownerSlug})
      MATCH (t:\`${kind.targetLabel}\` {slug: $target})
      UNWIND $sections AS s
      CREATE (p)-[:${kind.noteEdge}]->(d:Description { id: s.id, order: s.order, content: s.content })
      CREATE (d)-[:${kind.aboutEdge}]->(t)${SECTION_SOURCES}
      RETURN count(d) AS n`,
    guard: true,
    parameters: { ...parameters, sections: sectionRows(`desc:${kind.idKind}:${ownerSlug}:${target}`, sections) },
  }] : [])]

  try {
    const res = await updateEntity(env, {
      labels: [kind.ownerLabel], slug: ownerSlug, actor: actorOf(guard), via: 'editor', summary: [`note:${kind.noteEdge}`], extra,
    })
    if (res === 'missing') return json({ error: `Finnes ikke: ${kind.ownerLabel.toLowerCase()} ${ownerSlug} eller ${kind.targetLabel} ${target}` }, 404)
    return json({ ok: true, count: sections.length })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
