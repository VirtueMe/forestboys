import { describe, expect, it } from 'vitest'
import { RESOLVE_LABELS } from './slug.ts'
import { KIND_ROUTES } from '../../src/utils/slugResolver.ts'
import { ENTITY_NAME_QUERIES } from '../../src/utils/entityNameQueries.ts'
import { QUERIES } from './registry.ts'

describe('slug.resolve', () => {
  it('names the same kinds as the browser has routes for', () => {
    expect([...RESOLVE_LABELS].sort()).toEqual(Object.keys(KIND_ROUTES).sort())
  })
})

describe('entityname.*', () => {
  it('has a query for every kind the browser maps to one', () => {
    for (const what of Object.values(ENTITY_NAME_QUERIES)) expect(QUERIES.has(`entityname.${what}`), what).toBe(true)
  })
  it('has no query the browser does not map', () => {
    const mapped = new Set(Object.values(ENTITY_NAME_QUERIES).map(w => `entityname.${w}`))
    for (const name of QUERIES.keys()) if (name.startsWith('entityname.')) expect(mapped.has(name), name).toBe(true)
  })
})
