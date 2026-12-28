/**
 * A new or duplicated page of a kind with working copies (#542, #611): a stub in the graph (label, permanent `id`, slug,
 * `state: 'draft'`; who and when are in its `:Change`) and the rest in a working copy. The graph holds only published data
 * or this bare placeholder.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from './neo4j.ts'
import { createEntity, deleteEntity, type Actor } from './entity-facade.ts'
import { KIND_LABELS, copiedProps, copyName, freeSlug, slugIsFree, suggestSlug } from './duplicate.ts'
import {
  KINDS, findEntity, loadCopy, entitySections, nameProp, saveOps, saveProps, saveSections, type Entity, type SectionSave,
} from './entity-working.ts'
import { copyView } from './entity-working-view.ts'
import { holdCopy } from './working-copies.ts'
import { forgetLinks } from './working-links.ts'
import { SLUG_RE } from './slug-alias.ts'
import type { WorkingKind } from '../../src/utils/workingCopy.ts'

type Value = string | number | boolean | string[] | null

export interface StubInput {
  kind:      WorkingKind
  /** The node's own label, where the kind has two (an event); the kind's otherwise. */
  label?:    string
  slug:      string
  actor:     Actor
  props:     Record<string, Value>
  sections?: SectionSave[]
  /** `copy-of:…`, for the log. */
  summary?:  string[]
}

/** The stub and the ETag the next save is made on, or null when the slug is taken. A stub whose copy could not be written is removed. */
export async function createStub(env: Neo4jEnv, bucket: R2Bucket, input: StubInput): Promise<{ entity: Entity; etag: string } | null> {
  const { kind, slug, actor } = input
  const label = input.label ?? KINDS[kind].label
  if (!await createEntity(env, { label, slug, actor, via: 'editor', props: { state: 'draft' }, summary: input.summary })) return null
  try {
    const entity = await findEntity(env, kind, slug)
    if (!entity) throw new Error(`${label} ${slug} was not found after it was made`)
    let out = await saveProps(bucket, entity, null, actor, input.props)
    if (!('error' in out) && input.sections?.length) out = await saveSections(env, bucket, entity, out.etag, actor, input.sections)
    if ('error' in out) throw new Error(out.error)
    return { entity, etag: out.etag }
  } catch (e) {
    await deleteEntity(env, { label, slug, actor, via: 'editor' })
    throw e
  }
}

/** The name a stub goes by, for the delete dialog: only its working copy has one. */
export const stubName = async (bucket: R2Bucket, entity: Entity): Promise<string> => (await loadCopy(bucket, entity)).copy.name

/**
 * Remove a stub, its working copy and the links waiting for it elsewhere: nothing of it was ever published, so nothing goes
 * to the trash. False when it is being saved or published, or is gone already.
 */
export async function deleteStub(env: Neo4jEnv, bucket: R2Bucket, entity: Entity, actor: Actor): Promise<boolean> {
  const hold = await holdCopy(bucket, entity.kind, entity.id)
  if (!hold) return false
  try {
    if (!await deleteEntity(env, { label: entity.label, slug: entity.slug, actor, via: 'editor' })) {
      await hold.release()
      return false
    }
  } catch (e) {
    await hold.release()
    throw e
  }
  await hold.remove()
  await forgetLinks(bucket, entity.id)
  return true
}

/** Put a new link in `holder`'s working copy, beside what waits there. */
export async function addLink(
  bucket: R2Bucket, holder: Entity, actor: Actor, link: { type: string; from: string; to: string; props: Record<string, unknown> },
): Promise<void> {
  const { etag } = await loadCopy(bucket, holder)
  const out = await saveOps(bucket, holder, etag, actor, copy => Promise.resolve({ ops: [...copy.ops, { op: 'add-edge', ...link, was: null }] }))
  if ('error' in out) throw new Error(out.error)
}

export type StubCopy =
  | { ok: true; slug: string; sections: number }
  | { ok: false; status: number; error: string }

/**
 * Duplicate a page: the original as its editor sees it (published, with what waits in its copy), under a name and slug
 * of its own. As for every kind, relations, images and source links are not taken.
 */
export async function duplicateStub(
  env: Neo4jEnv, bucket: R2Bucket, kind: WorkingKind, from: string, actor: Actor, wanted?: string,
): Promise<StubCopy> {
  const orig = await findEntity(env, kind, from)
  if (!orig || !KIND_LABELS[kind].includes(orig.label)) return { ok: false, status: 404, error: 'Not found' }
  const view = await copyView(env, bucket, orig)
  const waiting = Object.fromEntries(Object.entries(view.props).filter(([k]) => k !== 'slug').map(([k, c]) => [k, c.to]))
  const props = copiedProps({ ...orig.props, ...waiting }) as Record<string, Value>
  const prop = nameProp(orig)
  const oldName = props[prop]
  const name = copyName(typeof oldName === 'string' ? oldName : from)

  let slug: string | null
  if (wanted !== undefined) {
    if (!SLUG_RE.test(wanted) || wanted === 'new') return { ok: false, status: 400, error: 'slug må være små bokstaver, tall og bindestrek' }
    slug = await slugIsFree(env, orig.label, wanted) ? wanted : null
  } else slug = await freeSlug(env, orig.label, suggestSlug(name))
  if (!slug) return { ok: false, status: 409, error: wanted === undefined ? 'Fant ingen ledig slug' : `Slug finnes allerede: ${wanted}` }

  const sections = (view.sections ?? await entitySections(env, orig)).map(s => ({ order: s.order, content: s.content }))
  const made = await createStub(env, bucket, {
    kind, label: orig.label, slug, actor, sections, summary: [`copy-of:${orig.label}:${from}`], props: { ...props, [prop]: name },
  })
  return made ? { ok: true, slug, sections: sections.length } : { ok: false, status: 409, error: `Slug finnes allerede: ${slug}` }
}
