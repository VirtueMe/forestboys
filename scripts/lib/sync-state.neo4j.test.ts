/**
 * What the Sanity sync does with `state` (#372): what it creates is `published`, and what it updates keeps the state it
 * has, so a draft made in the graph stays a draft through the nightly run. Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: localhost only, and everything runs in one transaction that is rolled back, so nothing is left
 * behind, even if the test crashes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import neo4j from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import * as place from './place-sync.ts'
import * as org from './org-sync.ts'
import * as outline from './outline-sync.ts'
import * as transport from './transport-sync.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const CDN = 'https://cdn.sanity.io/images/7r6kqtqy/production/'

const driver = ENABLED ? neo4jDriver() : (null as never)

describe.skipIf(!ENABLED)('the sync and the publication state, against the local Neo4j', () => {
  beforeAll(() => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
  })
  afterAll(async () => { await driver.close() })

  it('creates every kind it makes as published, and a Sanity photo with it', async () => {
    const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    const tx = session.beginTransaction()
    try {
      const row = (key: string) => ({ id: `${P}${key}-sid`, props: { slug: `${P}${key}`, sanityId: `${P}${key}-sid`, canonicalName: key } })
      await tx.run(place.createQuery(place.LOCATION), { rows: [row('loc')] })
      await tx.run(place.createQuery(place.STATION), { rows: [row('stn')] })
      await tx.run(org.createQuery(org.ORGANIZATION), { rows: [row('org')] })
      await tx.run(transport.CREATE_QUERY, { rows: [row('tr')] })
      await tx.run(outline.CREATE_QUERY, { rows: [{ ...row('out'), descId: `${P}d`, content: 'x' }] })
      await tx.run(transport.GALLERY_QUERY, { rows: [{ id: `${P}tr-sid`, images: [{ id: `${P}img`, url: `${CDN}a.png`, assetRef: `${P}a`, order: 1 }] }] })

      const states = async (label: string, key: string, id: string) =>
        (await tx.run(`MATCH (n:\`${label}\` {${key}: $id}) RETURN n.state AS s`, { id })).records.map(r => r.get('s'))
      expect(await states('Location', 'slug', `${P}loc`)).toEqual(['published'])
      expect(await states('Station', 'slug', `${P}stn`)).toEqual(['published'])
      expect(await states('Organization', 'slug', `${P}org`)).toEqual(['published'])
      expect(await states('Transport', 'slug', `${P}tr`)).toEqual(['published'])
      expect(await states('Outline', 'slug', `${P}out`)).toEqual(['published'])
      expect(await states('Source', 'id', `${P}img`)).toEqual(['published'])
    } finally {
      await tx.rollback()
      await session.close()
    }
  })

  it('leaves the state alone when it updates a node, so a draft stays a draft', async () => {
    const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    const tx = session.beginTransaction()
    try {
      await tx.run(`
        CREATE (:Location {slug: $p + 'loc', sanityId: $p + 'loc-sid', state: 'draft'}),
               (:Station {slug: $p + 'stn', sanityId: $p + 'stn-sid', state: 'draft'}),
               (:Organization {slug: $p + 'org', sanityId: $p + 'org-sid', state: 'draft'}),
               (:Transport {slug: $p + 'tr', sanityId: $p + 'tr-sid', state: 'draft'}),
               (:Outline {slug: $p + 'out', sanityId: $p + 'out-sid', state: 'draft'})`, { p: P })
      const row = (key: string) => ({ id: `${P}${key}-sid`, props: { canonicalName: `New ${key}` }, stamps: { canonicalName_sha: 'abc' }, at: '2026-12-16T00:00:00Z', dropUnit: false })
      await tx.run(place.applyQuery(place.LOCATION), { rows: [row('loc')] })
      await tx.run(place.applyQuery(place.STATION), { rows: [row('stn')] })
      await tx.run(org.applyQuery(org.ORGANIZATION), { rows: [row('org')] })
      await tx.run(transport.APPLY_QUERY, { rows: [row('tr')] })
      await tx.run(outline.APPLY_QUERY, { rows: [row('out')] })

      const r = await tx.run(`
        MATCH (n) WHERE n.slug STARTS WITH $p RETURN labels(n)[0] AS kind, n.state AS state, n.canonicalName AS name ORDER BY kind`, { p: P })
      expect(r.records.map(x => [x.get('kind'), x.get('state'), x.get('name')])).toEqual([
        ['Location', 'draft', 'New loc'], ['Organization', 'draft', 'New org'], ['Outline', 'draft', 'New out'],
        ['Station', 'draft', 'New stn'], ['Transport', 'draft', 'New tr'],
      ])
    } finally {
      await tx.rollback()
      await session.close()
    }
  })
})
