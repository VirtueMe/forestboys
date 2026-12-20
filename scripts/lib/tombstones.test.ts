import { describe, expect, it, vi } from 'vitest'
import type { Driver } from 'neo4j-driver'
import { TOMBSTONED_IDS_QUERY, tombstonedIds } from './tombstones.ts'

const driverWith = (ids: string[]) => {
  const close = vi.fn(() => Promise.resolve())
  const run = vi.fn(() => Promise.resolve({ records: ids.map(id => ({ get: () => id })) }))
  return { driver: { session: () => ({ run, close }) } as unknown as Driver, run, close }
}

describe('tombstonedIds (#519)', () => {
  it('is the set of Sanity ids an editor deleted, so a sync does not create them again', async () => {
    const { driver, run, close } = driverWith(['a', 'b'])
    expect(await tombstonedIds(driver)).toEqual(new Set(['a', 'b']))
    expect(run).toHaveBeenCalledWith(TOMBSTONED_IDS_QUERY)
    expect(close).toHaveBeenCalled()
  })

  it('asks only for tombstones that have a Sanity id', () => {
    expect(TOMBSTONED_IDS_QUERY).toContain('t.sanityId IS NOT NULL')
  })
})
