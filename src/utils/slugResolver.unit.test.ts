import { describe, expect, it } from 'vitest'
import { matchSlug, KIND_ROUTES } from './slugResolver.ts'
import { resolveLinkTarget } from './portableText.ts'

describe('units among the pages a slug can name (#287)', () => {
  const unit = { label: 'Unit', slug: 'raf' }, org = { label: 'Organization', slug: 'raf' }

  it('gives a unit its own address', () => {
    expect(KIND_ROUTES.Unit).toBe('/district/')
    expect(matchSlug([unit], 'raf')).toEqual({ kind: 'hit', hit: { path: '/district/raf', label: 'Unit', slug: 'raf' } })
  })

  it('leaves a shared slug to the other page', () => {
    expect(matchSlug([unit, org], 'raf')).toMatchObject({ kind: 'hit', hit: { label: 'Organization' } })
  })

  it('reads a relative link to a district', () => {
    expect(resolveLinkTarget('../district/d-13')).toEqual({ kind: 'internal', href: '/district/d-13' })
  })
})
