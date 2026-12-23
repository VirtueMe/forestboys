/**
 * What only a working copy holds (#539, functions/_lib/working-ops.ts), applied to the local Neo4j. Opt in with
 * `npm run test:neo4j`. Everything it makes has a slug that starts with `zz-test-<run>-` and is removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { contentSha } from '~/_lib/stable-sha.ts'
import { noteSha, readNote, sourcesSha } from '~/_lib/working-ops.ts'
import { applyEntityOps, checkDescriptionDrift, checkWorkingDrift, type BundleOp } from './_apply.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)
const ola = `${P}ola`, a = `${P}a`, b = `${P}b`
const me = `Person:${ola}`
const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])

const apply = (ops: BundleOp[]) => applyEntityOps(env, me,
  { entityId: me, ops, derivedFrom: { sanityId: 'x', sanityRev: 'r' }, source: 's', generatedAt: 't' }, 'bundle:test:t', '2026-12-23T00:00:00.000Z',
  { actor: { id: 'zz-test-user' }, via: 'editor' })
const stays = () => q<{ id: string; to: string; role: string | null; ref: string | null }>(
  `MATCH (:Person {slug: $ola})-[r:STATIONED_AT]->(l) RETURN r.id AS id, l.slug AS to, r.role AS role, r.sourceRef AS ref ORDER BY id`, { ola })

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' OR n.id CONTAINS 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(E.NEO4J_TEST !== '1')('a working copy\'s own ops, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Person {slug: $ola}), (:Location {slug: $a}), (:Location {slug: $b}), (:Unit {slug: $a}),
             (:Source {id: $a, slug: $a}), (:Source {id: $b, slug: $b})`, { ola, a, b })
  })
  afterAll(cleanup)

  it('keeps two links to the same page apart by their id, moves one with what it carried, and takes one away', async () => {
    const add = (edgeId: string, place: string, props: Record<string, unknown>): BundleOp =>
      ({ op: 'add-edge', type: 'STATIONED_AT', from: me, to: `Location:${place}`, edgeId: `${P}${edgeId}`, props, was: null })
    await apply([add('1', a, { role: 'x', sourceRef: 'kept' }), add('2', a, { role: 'y' })])
    expect((await stays()).map(s => [s.to, s.role])).toEqual([[a, 'x'], [a, 'y']])

    await apply([{ op: 'set-note', note: 'stay', target: `${P}1`, expectedSha: '', sections: [{ order: 1, content: BLOCKS('note') }] }])
    await apply([{ ...add('1', b, { role: 'z' }), was: { role: 'x' } } as BundleOp])
    expect((await stays())[0]).toMatchObject({ to: b, role: 'z', ref: 'kept' })
    // Its note follows it.
    expect(await q(`MATCH (:Person {slug: $ola})-[:HAS_STATIONED_NOTE]->()-[:ABOUT_PLACE]->(l) RETURN l.slug AS to`, { ola })).toEqual([{ to: b }])

    await apply([{ op: 'remove-edge', type: 'STATIONED_AT', from: me, to: `Location:${b}`, edgeId: `${P}1` }])
    expect((await stays()).map(s => s.role)).toEqual(['y'])
    expect(await readNote(env, ola, 'stay', `${P}1`)).toEqual([])
  })

  it('reports a link that is not as the op found it', async () => {
    const op = (was: Record<string, unknown> | null): BundleOp =>
      ({ op: 'add-edge', type: 'STATIONED_AT', from: me, to: `Location:${a}`, edgeId: `${P}2`, props: {}, was })
    expect(await checkWorkingDrift(env, me, [op({ role: 'y' })])).toEqual([])
    expect(await checkWorkingDrift(env, me, [op({ role: 'other' })])).toHaveLength(1)
    expect(await checkWorkingDrift(env, me, [op(null)])).toHaveLength(1)
  })

  it('writes a description with its sources, changes the sources alone, and removes it', async () => {
    const set = (citations: string[], expectedSha: string, expectedSourcesSha: string): BundleOp => ({
      op: 'set-description', order: 1, content: BLOCKS('text'), expectedSha, expectedSourcesSha,
      citations: citations.map(sourceId => ({ inline: false, sourceId })), sourcedFromId: null,
    })
    const none = await sourcesSha({})
    expect(await checkWorkingDrift(env, me, [set([a], '', none)])).toEqual([])
    await apply([set([a], '', none)])
    const sha = await contentSha(BLOCKS('text'))
    const withA = await sourcesSha({ citations: [{ inline: false, sourceId: a }] })
    expect(await checkWorkingDrift(env, me, [set([b], sha, none)])).toHaveLength(1)
    expect(await checkWorkingDrift(env, me, [set([b], sha, withA)])).toEqual([])
    await apply([set([b], sha, withA)])
    expect(await q(`MATCH (:Person {slug: $ola})-[:HAS_CONTENT]->()-[:CITES]->(s) RETURN s.id AS id`, { ola })).toEqual([{ id: b }])

    const remove: BundleOp = { op: 'remove-description', order: 1, expectedSha: sha }
    expect(await checkDescriptionDrift(env, me, [remove])).toEqual([])
    await apply([remove])
    expect(await q(`MATCH (:Person {slug: $ola})-[:HAS_CONTENT]->(d) RETURN d.order AS o`, { ola })).toEqual([])
  })

  it('writes the note on a membership and takes it away', async () => {
    const note = (text: string | null, expectedSha: string): BundleOp => ({
      op: 'set-note', note: 'membership', target: `Unit:${a}`, expectedSha,
      sections: text ? [{ order: 1, content: BLOCKS(text), citations: [{ inline: true, sourceId: a }] }] : [],
    })
    await apply([note('first', '')])
    const sha = await noteSha(await readNote(env, ola, 'membership', `Unit:${a}`))
    expect(await checkWorkingDrift(env, me, [note('second', sha)])).toEqual([])
    expect(await checkWorkingDrift(env, me, [note('second', '')])).toHaveLength(1)
    await apply([note(null, sha)])
    expect(await readNote(env, ola, 'membership', `Unit:${a}`)).toEqual([])
  })

  it('writes nothing when the rename that would follow cannot go through', async () => {
    await q(`CREATE (:Person {slug: $taken})`, { taken: `${P}taken` })
    await expect(apply([{ op: 'set-props', props: { canonicalName: { from: null, to: 'Ny' }, slug: { from: ola, to: `${P}taken` } } }])).rejects.toThrow('rename')
    expect(await q(`MATCH (p:Person {slug: $ola}) RETURN p.canonicalName AS n`, { ola })).toEqual([{ n: null }])
  })
})
