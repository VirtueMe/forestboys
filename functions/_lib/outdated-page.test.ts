/** A save from a page loaded before there were working copies (#595): told to reload, not that someone else has saved. */
import { describe, expect, it } from 'vitest'
import { memoryR2 } from './memory-r2.ts'
import { loadCopy, saveProps, type Entity } from './entity-working.ts'
import { seenEtag } from './working-request.ts'

const unit: Entity = { kind: 'unit', label: 'Unit', id: 'u1', slug: 'enhet', props: { canonicalName: 'Enhet' } }
const actor = { id: 'a', name: 'Kari' }
const request = (headers: Record<string, string> = {}) => new Request('https://x.example/', { method: 'PATCH', headers })

async function withCopy() {
  const bucket = memoryR2() as never
  const saved = await saveProps(bucket, unit, null, actor, { country: 'Norge' })
  if ('error' in saved) throw new Error(saved.error)
  return { bucket, etag: saved.etag }
}

describe('a save from an outdated page', () => {
  it('is told to reload when it names neither its page nor a version and a copy waits', async () => {
    const { bucket } = await withCopy()
    const out = await saveProps(bucket, unit, seenEtag(request()), actor, { country: 'England' })
    expect(out).toMatchObject({ status: 409, code: 'outdated', error: 'Siden er utdatert. Last den på nytt.' })
    expect(out).not.toHaveProperty('etag')
  })

  it('a current page that saw no copy, when one has been saved since, gets the conflict', async () => {
    const { bucket, etag } = await withCopy()
    const out = await saveProps(bucket, unit, seenEtag(request({ 'X-Working-Unit': 'enhet' })), actor, { country: 'England' })
    expect(out).toMatchObject({ status: 409, code: 'conflict', etag })
  })

  it('a save with neither goes through where there is no copy, as the first after «Opprett» does', async () => {
    const bucket = memoryR2() as never
    expect(await saveProps(bucket, unit, seenEtag(request()), actor, { country: 'England' })).toHaveProperty('etag')
    expect((await loadCopy(bucket, unit)).copy.ops).toHaveLength(1)
  })
})
