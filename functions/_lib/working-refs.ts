/**
 * The graph side of a working copy's references (#545, src/utils/workingRefs.ts): which pages there are, and a copy made
 * ready for the bundle apply.
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { PAGE_LABELS } from './page-id.ts'
import { KIND_LABELS } from './duplicate.ts'
import { labelExpr } from './entity-images.ts'
import { contentSha } from './stable-sha.ts'
import { noteOwner, noteSha, readNote, type NoteSection } from './working-ops.ts'
import type { BundleOp } from './bundle-validate.ts'
import type { WorkingCopy } from '../../src/utils/workingCopy.ts'
import { contentToIds, pageIndex, referredKeys, toSlugs, type PageIndex, type PageRef } from '../../src/utils/workingRefs.ts'

const IS_PAGE = PAGE_LABELS.map(l => `n:\`${l}\``).join(' OR ')

/** The pages that `keys` name, each key a slug, an old slug or an id. */
export async function loadPageIndex(env: Neo4jEnv, keys: readonly string[]): Promise<PageIndex> {
  if (!keys.length) return pageIndex([])
  const pages = await runCypher<PageRef>(env, `
    MATCH (n) WHERE (${IS_PAGE}) AND n.id IS NOT NULL
      AND (n.slug IN $keys OR n.id IN $keys OR EXISTS { MATCH (a:SlugAlias)-[:ALIAS_OF]->(n) WHERE a.slug IN $keys })
    RETURN labels(n)[0] AS label, n.slug AS slug, n.id AS id`, { keys: [...keys] }, 'Read')
  const aliases = await runCypher<{ route: string; slug: string; id: string }>(env, `
    MATCH (a:SlugAlias)-[:ALIAS_OF]->(n) WHERE a.slug IN $keys AND n.id IS NOT NULL
    RETURN a.route AS route, a.slug AS slug, n.id AS id`, { keys: [...keys] }, 'Read')
  return pageIndex(pages, aliases)
}

export type Publishable =
  | { ok: true; entityId: string; ops: BundleOp[] }
  | { ok: false; error: 'gone' }                          // the page itself is no longer there
  | { ok: false; error: 'missing'; missing: string[] }    // it refers to pages that are no longer there

/**
 * The copy's ops as the bundle apply takes them: the entity and everything referred to by the slug and label it has now.
 *
 * A `set-description` was made from a content in id form, so that is how the live one is compared with it: a link that
 * changed only because its page was renamed is no change. Where it is the same, `expectedSha` becomes the live content's
 * own, which is what the apply checks. Where it is not, it is left, and the apply reports the drift.
 */
export async function publishableOps(env: Neo4jEnv, copy: WorkingCopy): Promise<Publishable> {
  // By label, so the id's constraint is what finds it.
  const own = `n:${labelExpr(...KIND_LABELS[copy.kind])}`
  const [self] = await runCypher<{ label: string; slug: string }>(env,
    `MATCH (${own} {id: $id}) RETURN labels(n)[0] AS label, n.slug AS slug`, { id: copy.id }, 'Read')
  if (!self) return { ok: false, error: 'gone' }

  const live = await runCypher<{ order: number; content: string | null }>(env, `
    MATCH (${own} {id: $id})-[:HAS_CONTENT]->(d:Description)
    RETURN d.order AS order, d.content AS content`, { id: copy.id }, 'Read')
  // Stored in id form: a note's live content is read by the slugs, so those are found first.
  const first = await loadPageIndex(env, referredKeys(copy.ops))
  const notes = new Map<BundleOp, NoteSection[]>()
  // One at a time: a removal of a gone page's link translates to nothing, and the rest must keep their own beside them.
  for (const held of copy.ops) {
    for (const op of toSlugs([held], first).value) {
      if (op.op === 'set-note') notes.set(held, await readNote(env, noteOwner(op, self.label, self.slug), op.note, op.target))
    }
  }
  const contents = [...live.flatMap(d => d.content ? [d.content] : []), ...[...notes.values()].flat().map(s => s.content)]
  const ix = await loadPageIndex(env, referredKeys(copy.ops, contents))

  const { missing } = toSlugs(copy.ops, ix)
  if (missing.length) return { ok: false, error: 'missing', missing }

  // One at a time, so each keeps its own beside it: a removal of a gone page's link translates to nothing.
  const pairs = copy.ops.flatMap(held => toSlugs([held], ix).value.map(op => ({ held, op })))
  const ops = await Promise.all(pairs.map(async ({ held, op }): Promise<BundleOp> => {
    if (op.op === 'set-note') {
      const now = notes.get(held)
      if (held.op !== 'set-note' || !now?.length) return op
      const inIds = await noteSha(now.map(s => ({ ...s, content: contentToIds(s.content, ix) })))
      return inIds === held.expectedSha ? { ...op, expectedSha: await noteSha(now) } : op
    }
    if (op.op !== 'set-description' && op.op !== 'remove-description') return op
    const now = live.find(d => Number(d.order) === op.order)?.content
    if (!now || await contentSha(contentToIds(now, ix)) !== op.expectedSha) return op
    return { ...op, expectedSha: await contentSha(now) }
  }))
  return { ok: true, entityId: `${self.label}:${self.slug}`, ops }
}
