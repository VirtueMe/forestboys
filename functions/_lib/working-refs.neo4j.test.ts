/**
 * A working copy against the local Neo4j and a fake R2 (#545): what it refers to is renamed before it is published.
 * Opt in with `npm run test:neo4j`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher } from './neo4j.ts'
import { memoryR2 } from './memory-r2.ts'
import { renameSlug } from './slug-rename.ts'
import { contentSha } from './stable-sha.ts'
import { loadPageIndex, publishableOps } from './working-refs.ts'
import { readWorkingCopy, writeWorkingCopy } from './working-copies.ts'
import { applyEntityOps, checkDescriptionDrift, checkMissingEnds, type BundleOp as ApplyOp } from '../api/admin/proposals/_apply.ts'
import { contentToIds, referredKeys, toIds } from '../../src/utils/workingRefs.ts'
import type { BundleOp } from './bundle-validate.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: process.env.NEO4J_URI ?? 'bolt://localhost:7687',
  NEO4J_USERNAME: process.env.NEO4J_USERNAME ?? 'neo4j',
  NEO4J_PASSWORD: process.env.NEO4J_PASSWORD ?? '',
}
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const BY = { actor: { id: 'zz-test-user', name: 'Test' }, via: 'editor' as const }
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)

const link = (slug: string) => JSON.stringify([{
  _type: 'block', _key: 'b', markDefs: [{ _key: 'm', _type: 'link', href: `/person/${slug}` }],
  children: [{ _type: 'span', _key: 's', text: 'venn', marks: ['m'] }],
}])

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' OR n.id STARTS WITH 'desc:person:zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('a working copy and renamed pages, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  afterAll(cleanup)

  it('publishes to the same pages after both were renamed and a freed slug was taken', async () => {
    const [ola, venn, op] = [`${P}ola`, `${P}venn`, `${P}op`]
    await q(`
      CREATE (p:Person {slug: $ola, id: randomUUID(), canonicalName: 'Ola'})
      CREATE (p)-[:HAS_CONTENT]->(:Description {id: 'desc:person:' + $ola + ':1', order: 1, content: $content})
      CREATE (:Person {slug: $venn, id: randomUUID(), canonicalName: 'Venn'})
      CREATE (:Operation {slug: $op, id: randomUUID(), codeName: 'Op'})`, { ola, venn, op, content: link(venn) })

    // The save: what the editor sends is by slug, what is stored is by id.
    const edits: BundleOp[] = [
      { op: 'set-description', order: 1, expectedSha: '', content: link(venn).replace('"text":"venn"', '"text":"god venn"') },
      { op: 'add-edge', type: 'PARTICIPATED_IN', from: `Person:${ola}`, to: `Operation:${op}` },
    ]
    const ix = await loadPageIndex(env, referredKeys(edits, [link(venn)]))
    const saved = toIds(edits, ix)
    expect(saved.missing).toEqual([])
    const description = saved.value[0] as Extract<BundleOp, { op: 'set-description' }>
    description.expectedSha = await contentSha(contentToIds(link(venn), ix))
    const [{ id }] = await q<{ id: string }>(`MATCH (p:Person {slug: $ola}) RETURN p.id AS id`, { ola })
    const bucket = memoryR2() as unknown as R2Bucket
    await writeWorkingCopy(bucket, { schemaVersion: 1, kind: 'person', id, name: 'Ola', editors: [], ops: saved.value }, null)

    // Before it is published: all three are renamed, and someone else takes the friend's old slug.
    for (const [label, from] of [['Person', ola], ['Person', venn], ['Operation', op]]) {
      expect(await renameSlug(env, { label, from, to: `${from}-2` }, BY)).toMatchObject({ ok: true })
    }
    await q(`MATCH (a:SlugAlias {slug: $venn}) DETACH DELETE a`, { venn })
    await q(`CREATE (:Person {slug: $venn, id: randomUUID(), canonicalName: 'En annen'})`, { venn })

    const stored = (await readWorkingCopy(bucket, 'person', id))!.copy
    const out = await publishableOps(env, stored)
    if (!out.ok) throw new Error(out.error)
    expect(out.entityId).toBe(`Person:${ola}-2`)
    const ops = out.ops as ApplyOp[]   // the apply's own, narrower type of the same ops
    // The link changed only by the rename, so it is no drift.
    expect(await checkDescriptionDrift(env, out.entityId, ops)).toEqual([])
    expect(await checkMissingEnds(env, out.entityId, ops)).toEqual([])
    await applyEntityOps(env, out.entityId, { entityId: out.entityId, ops, derivedFrom: { outlineId: 'x', outlineRev: 'x' }, source: 'test', generatedAt: '2026-12-22T00:00:00Z' },
      'bundle:test:x', '2026-12-22T00:00:00Z', BY)

    const [after] = await q<{ content: string; ops: string[] }>(`
      MATCH (p:Person {id: $id})-[:HAS_CONTENT]->(d:Description)
      RETURN d.content AS content, [(p)-[:PARTICIPATED_IN]->(o) | o.slug] AS ops`, { id })
    expect(after.content).toContain(`/person/${venn}-2`)
    expect(after.content).toContain('god venn')
    expect(after.ops).toEqual([`${op}-2`])
  })

  it('reports drift when the text changed in more than a link, and a page that is gone', async () => {
    const ola = `${P}drift`
    await q(`
      CREATE (p:Person {slug: $ola, id: $ola + '-id', canonicalName: 'Ola'})
      CREATE (p)-[:HAS_CONTENT]->(:Description {id: 'desc:person:' + $ola + ':1', order: 1, content: '[]'})`, { ola })
    const copy = { schemaVersion: 1 as const, kind: 'person' as const, id: `${ola}-id`, name: 'Ola', editors: [],
      ops: [{ op: 'set-description' as const, order: 1, expectedSha: await contentSha('[{"_type":"block"}]'), content: '[]' }] }

    const out = await publishableOps(env, copy)
    if (!out.ok) throw new Error(out.error)
    expect(await checkDescriptionDrift(env, out.entityId, out.ops as ApplyOp[])).toHaveLength(1)
    expect(await publishableOps(env, { ...copy, id: `${ola}-none` })).toEqual({ ok: false, error: 'gone' })
  })
})
