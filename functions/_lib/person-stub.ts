/**
 * A new or duplicated Person (#542): a stub in the graph (label, permanent `id`, slug, `state: 'draft'`; who and when
 * are in its `:Change`) and the rest in a working copy. The graph holds only published data or this bare placeholder.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from './neo4j.ts'
import { createEntity, deleteEntity, type Actor } from './entity-facade.ts'
import { copiedProps, copyName, freeSlug, slugIsFree, suggestSlug } from './duplicate.ts'
import { findEntity, loadCopy, entitySections, saveProps, saveSections, type Entity, type SectionSave } from './entity-working.ts'
import { copyView } from './entity-working-view.ts'
import { removeWorkingCopy } from './working-copies.ts'
import { SLUG_RE } from './slug-alias.ts'

type Scalar = string | number | boolean | null

export interface StubInput {
  slug:      string
  actor:     Actor
  props:     Record<string, Scalar>
  sections?: SectionSave[]
  /** `copy-of:…`, for the log. */
  summary?:  string[]
}

/** The ETag the next save is made on, or null when the slug is taken. A stub whose copy could not be written is removed. */
export async function createPersonStub(env: Neo4jEnv, bucket: R2Bucket, input: StubInput): Promise<{ etag: string } | null> {
  const { slug, actor } = input
  if (!await createEntity(env, { label: 'Person', slug, actor, via: 'editor', props: { state: 'draft' }, summary: input.summary })) return null
  try {
    const person = await findEntity(env, 'person', slug)
    if (!person) throw new Error(`Person ${slug} was not found after it was made`)
    let out = await saveProps(bucket, person, null, actor, input.props)
    if (!('error' in out) && input.sections?.length) out = await saveSections(env, bucket, person, out.etag, actor, input.sections)
    if ('error' in out) throw new Error(out.error)
    return { etag: out.etag }
  } catch (e) {
    await deleteEntity(env, { label: 'Person', slug, actor, via: 'editor' })
    throw e
  }
}

/** The name a stub goes by, for the delete dialog: only its working copy has one. */
export const stubName = async (bucket: R2Bucket, person: Entity): Promise<string> => (await loadCopy(bucket, person)).copy.name

/** Remove a stub and its working copy: nothing of it was ever published, so nothing goes to the trash. */
export async function deletePersonStub(env: Neo4jEnv, bucket: R2Bucket, slug: string, id: string, actor: Actor): Promise<boolean> {
  if (!await deleteEntity(env, { label: 'Person', slug, actor, via: 'editor' })) return false
  await removeWorkingCopy(bucket, 'person', id)
  return true
}

export type StubCopy =
  | { ok: true; slug: string; sections: number }
  | { ok: false; status: number; error: string }

/**
 * Duplicate a Person: the original as its editor sees it (published, with what waits in its copy), under a name and slug
 * of its own. As for every kind, relations, images and source links are not taken.
 */
export async function duplicatePerson(env: Neo4jEnv, bucket: R2Bucket, from: string, actor: Actor, wanted?: string): Promise<StubCopy> {
  const orig = await findEntity(env, 'person', from)
  if (!orig) return { ok: false, status: 404, error: 'Not found' }
  const view = await copyView(env, bucket, orig)
  const waiting = Object.fromEntries(Object.entries(view.props).filter(([k]) => k !== 'slug').map(([k, c]) => [k, c.to]))
  const props = copiedProps({ ...orig.props, ...waiting }) as Record<string, Scalar>
  const name = copyName(typeof props.canonicalName === 'string' ? props.canonicalName : from)

  let slug: string | null
  if (wanted !== undefined) {
    if (!SLUG_RE.test(wanted) || wanted === 'new') return { ok: false, status: 400, error: 'slug må være små bokstaver, tall og bindestrek' }
    slug = await slugIsFree(env, 'Person', wanted) ? wanted : null
  } else slug = await freeSlug(env, 'Person', suggestSlug(name))
  if (!slug) return { ok: false, status: 409, error: wanted === undefined ? 'Fant ingen ledig slug' : `Slug finnes allerede: ${wanted}` }

  const sections = (view.sections ?? await entitySections(env, orig)).map(s => ({ order: s.order, content: s.content }))
  const made = await createPersonStub(env, bucket, {
    slug, actor, sections, summary: [`copy-of:Person:${from}`], props: { ...props, canonicalName: name },
  })
  return made ? { ok: true, slug, sections: sections.length } : { ok: false, status: 409, error: `Slug finnes allerede: ${slug}` }
}
