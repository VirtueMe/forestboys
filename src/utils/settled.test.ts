import { afterEach, describe, expect, it, vi } from 'vitest'
import { core, errorText, partsOf } from './settled.ts'

const ok  = <T>(value: T): PromiseSettledResult<T> => ({ status: 'fulfilled', value })
const bad = (reason: unknown): PromiseSettledResult<never> => ({ status: 'rejected', reason })

afterEach(() => vi.restoreAllMocks())

describe('core', () => {
  it('gives the value of the query that decides whether the page exists, an empty answer included', () => {
    expect(core(ok([{ slug: 'a' }]))).toEqual([{ slug: 'a' }])
    expect(core(ok([]))).toEqual([]) // an answered query with no row is «ikke funnet», decided by the page, not here
  })

  it('throws what a rejected query threw, so the page cannot take a failure for a missing page', () => {
    const err = new Error('HTTP 500')
    expect(() => core(bad(err))).toThrow(err)
  })
})

describe('partsOf', () => {
  it('passes a value through and notes nothing', () => {
    const failed: string[] = []
    expect(partsOf(failed)('bilde', ok(['x']), [])).toEqual(['x'])
    expect(failed).toEqual([])
  })

  it('gives the fallback for a failed part, names it once, and logs the error', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed: string[] = []
    const part = partsOf(failed)
    expect(part('bilde', bad(new Error('x')), [])).toEqual([])
    expect(part('bilde', bad(new Error('y')), [])).toEqual([])
    expect(part('relasjoner', bad('plain text'), null)).toBeNull()
    expect(failed).toEqual(['bilde', 'relasjoner'])
    expect(log).toHaveBeenCalledTimes(3)
  })

  it('keeps each part to itself: one failing does not change another', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed: string[] = []
    const part = partsOf(failed)
    expect(part('a', bad(new Error('x')), 0)).toBe(0)
    expect(part('b', ok(2), 0)).toBe(2)
    expect(failed).toEqual(['a'])
  })
})

describe('errorText', () => {
  it('reads an Error, and anything else as text', () => {
    expect(errorText(new Error('nede'))).toBe('nede')
    expect(errorText('nede')).toBe('nede')
    expect(errorText(500)).toBe('500')
  })
})
