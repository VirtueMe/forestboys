import { describe, expect, it } from 'vitest'
import type { R2Bucket } from '@cloudflare/workers-types'
import { memoryR2 } from './memory-r2.ts'
import { listWorkingCopies, readWorkingCopy, removeWorkingCopy, writeWorkingCopy } from './working-copies.ts'
import { withEditor, type WorkingCopy } from '../../src/utils/workingCopy.ts'

const fake = () => { const r2 = memoryR2(); return { r2, bucket: r2 as unknown as R2Bucket } }
const jan  = { id: 'u1', name: 'Jan', at: '2026-12-22T10:00:00Z' }
const kari = { id: 'u2', name: 'Kari', at: '2026-12-22T11:00:00Z' }
const copy = (name: string, slug = 'ola'): WorkingCopy => ({
  schemaVersion: 1, kind: 'person', slug, name, editors: [jan],
  ops: [{ op: 'set-props', props: { canonicalName: { from: 'Ola', to: name } } }],
})

describe('working copies', () => {
  it('writes, reads and removes one under working/<kind>/<slug>.json', async () => {
    const { r2, bucket } = fake()
    const etag = await writeWorkingCopy(bucket, copy('Ola N'), null)
    expect(r2.keys()).toEqual(['working/person/ola.json'])
    expect(await readWorkingCopy(bucket, 'person', 'ola')).toEqual({ copy: copy('Ola N'), etag })
    await removeWorkingCopy(bucket, 'person', 'ola')
    expect(await readWorkingCopy(bucket, 'person', 'ola')).toBeNull()
  })

  it('refuses a first save over a copy that exists, and a save made from a stale one', async () => {
    const { bucket } = fake()
    const first = await writeWorkingCopy(bucket, copy('A'), null)
    expect(await writeWorkingCopy(bucket, copy('B'), null)).toBeNull()
    expect(await writeWorkingCopy(bucket, copy('C'), first)).not.toBeNull()
    expect(await writeWorkingCopy(bucket, copy('D'), first)).toBeNull()
    expect((await readWorkingCopy(bucket, 'person', 'ola'))!.copy.name).toBe('C')
  })

  it('does not bring back a copy that was removed since it was read', async () => {
    const { bucket } = fake()
    const etag = await writeWorkingCopy(bucket, copy('A'), null)
    await removeWorkingCopy(bucket, 'person', 'ola')
    expect(await writeWorkingCopy(bucket, copy('B'), etag)).toBeNull()
    expect(await readWorkingCopy(bucket, 'person', 'ola')).toBeNull()
  })

  it('lists them from the metadata, a slug with a slash and a space included', async () => {
    const { bucket } = fake()
    await writeWorkingCopy(bucket, copy('Ø', 'a b/c'), null)
    await writeWorkingCopy(bucket, { ...copy('Ola'), editors: withEditor([jan], kari) }, null)
    expect((await listWorkingCopies(bucket)).sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
      { kind: 'person', slug: 'a b/c', name: 'Ø', editor: 'Jan', at: jan.at },
      { kind: 'person', slug: 'ola', name: 'Ola', editor: 'Kari', at: kari.at },
    ])
  })

  it('names each editor once, the latest save last', () => {
    expect(withEditor(withEditor([jan], kari), { ...jan, at: 'later' }).map(e => e.id)).toEqual(['u2', 'u1'])
  })
})
