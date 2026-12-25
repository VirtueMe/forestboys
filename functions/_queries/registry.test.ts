import { describe, expect, it } from 'vitest'
import { QUERIES } from './registry.ts'
import { sectionsOf, usedParams, validateParams } from './define.ts'

const all = [...QUERIES.values()]
// `CALL {` is a read-only subquery (the galleries use it); `CALL name(` runs a procedure, which is refused.
const WRITE = /\b(CREATE|MERGE|SET|DELETE|REMOVE|CALL(?!\s*\{)|LOAD|FOREACH|DROP)\b/i

describe('the registry', () => {
  it('has queries, with names of the form area.what', () => {
    expect(all.length).toBeGreaterThan(0)
    for (const q of all) expect(q.name).toMatch(/^[a-z][a-z0-9]*\.[a-z][A-Za-z0-9]*$/)
    expect([...QUERIES.keys()]).toEqual(all.map(q => q.name))
  })

  it('declares exactly the parameters its Cypher uses', () => {
    for (const q of all) expect(Object.keys(q.params).sort(), q.name).toEqual(usedParams(q.cypher))
  })

  it('declares none of the names the server sets', () => {
    for (const q of all) expect(Object.keys(q.params), q.name).not.toContain('drafts')
  })

  it('contains no write clause (a read transaction refuses it too, this says so earlier)', () => {
    for (const q of all) expect(q.cypher.replace(/'[^']*'/g, "''"), q.name).not.toMatch(WRITE)
  })

  it('every public query applies the draft rule, or says why it need not', () => {
    for (const q of all.filter(q => q.access === 'public')) {
      if (q.draftRule) {
        expect(q.draftRule.none.trim().length, `${q.name}: the reason`).toBeGreaterThan(10)
      } else {
        expect(q.cypher, `${q.name} must use $drafts (visible()) or declare draftRule`).toContain('$drafts')
      }
    }
  })

  it('accepts a minimal request for each query', () => {
    for (const q of all) {
      const sample = Object.fromEntries(Object.entries(q.params).map(([k, t]) => [k, t === 'string' ? 'x' : typeof t === 'object' && 'list' in t ? ['x'] : typeof t === 'object' && 'enum' in t ? t.enum[0] : undefined]))
      expect(() => validateParams(q.params, sample), q.name).not.toThrow()
    }
  })

  it('applies the draft rule to the referrers too', () => {
    expect(QUERIES.get('source.referrers')!.cypher).toContain("coalesce(x.state, 'published')")
  })
})

describe('sectionsOf', () => {
  it('refuses a label or key that is not a plain name', () => {
    expect(() => sectionsOf('Source) DETACH DELETE (n', 'id')).toThrow()
    expect(() => sectionsOf('Source', 'id}) RETURN 1 //')).toThrow()
  })
})

describe('person names and working copies (#543)', () => {
  // A new list of people that forgot would show a draft with no name (#542).
  it('every query that returns a person\'s name says which columns, so an editor gets the copy\'s', () => {
    const names = /\bp\.canonicalName( \+[^\n]*?)? AS (name|targetName|personName)\b/
    const forgot = [...QUERIES.values()]
      .filter(q => q.cypher.includes('(p:Person') && names.test(q.cypher) && !q.workingNames && q.name !== 'person.bySlug')
      .map(q => q.name)
    expect(forgot).toEqual([])
  })
})
