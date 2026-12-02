import { describe, expect, it } from 'vitest'
import {
  defineQueries, MAX_STRING, ParamError, usedParams, validateParams, visible,
  type ParamSchema,
} from './define.ts'

const bad = (schema: ParamSchema, input: unknown) => {
  try { validateParams(schema, input) } catch (e) { return e }
  return null
}

describe('validateParams', () => {
  it('passes a valid object through, nothing else', () => {
    expect(validateParams({ id: 'string', n: 'int', b: 'bool' }, { id: 'a', n: 3, b: false }))
      .toEqual({ id: 'a', n: 3, b: false })
  })

  it('treats no parameters as an empty object', () => {
    expect(validateParams({}, undefined)).toEqual({})
    expect(validateParams({}, null)).toEqual({})
  })

  it('rejects a body that is not an object', () => {
    expect(bad({}, 'x')).toBeInstanceOf(ParamError)
    expect(bad({}, [])).toBeInstanceOf(ParamError)
  })

  it('refuses a parameter the schema does not declare, and names it', () => {
    const e = bad({ id: 'string' }, { id: 'a', extra: 1 })
    expect(e).toBeInstanceOf(ParamError)
    expect((e as Error).message).toContain('extra')
  })

  it('refuses the reserved name, even when the schema declares nothing', () => {
    const e = bad({}, { drafts: true })
    expect((e as Error).message).toContain('drafts')
    expect(bad({ id: 'string' }, { id: 'a', drafts: false })).toBeInstanceOf(ParamError)
  })

  it('refuses a prototype key as unknown, not as present', () => {
    expect(bad({}, JSON.parse('{"__proto__": 1}'))).toBeInstanceOf(ParamError)
    expect(bad({ id: 'string' }, { id: 'a', toString: 1 })).toBeInstanceOf(ParamError)
  })

  describe('string', () => {
    it('must be non-empty and at most MAX_STRING long', () => {
      expect(bad({ s: 'string' }, { s: '' })).toBeInstanceOf(ParamError)
      expect(bad({ s: 'string' }, { s: 5 })).toBeInstanceOf(ParamError)
      expect(bad({ s: 'string' }, {})).toBeInstanceOf(ParamError)
      expect(bad({ s: 'string' }, { s: 'x'.repeat(MAX_STRING) })).toBeNull()
      expect(bad({ s: 'string' }, { s: 'x'.repeat(MAX_STRING + 1) })).toBeInstanceOf(ParamError)
    })

    it('string? is optional and becomes null', () => {
      expect(validateParams({ s: 'string?' }, {})).toEqual({ s: null })
      expect(validateParams({ s: 'string?' }, { s: null })).toEqual({ s: null })
      expect(validateParams({ s: 'string?' }, { s: 'a' })).toEqual({ s: 'a' })
      expect(bad({ s: 'string?' }, { s: 4 })).toBeInstanceOf(ParamError)
    })
  })

  describe('int', () => {
    it('must be an integer within ±2^31', () => {
      expect(bad({ n: 'int' }, { n: 1.5 })).toBeInstanceOf(ParamError)
      expect(bad({ n: 'int' }, { n: '3' })).toBeInstanceOf(ParamError)
      expect(bad({ n: 'int' }, { n: NaN })).toBeInstanceOf(ParamError)
      expect(bad({ n: 'int' }, { n: 2 ** 31 + 1 })).toBeInstanceOf(ParamError)
      expect(bad({ n: 'int' }, { n: -(2 ** 31) })).toBeNull()
    })

    it('int? is optional', () => {
      expect(validateParams({ n: 'int?' }, {})).toEqual({ n: null })
      expect(validateParams({ n: 'int?' }, { n: 0 })).toEqual({ n: 0 })
    })
  })

  describe('bool', () => {
    it('must be a boolean', () => {
      expect(bad({ b: 'bool' }, { b: 'true' })).toBeInstanceOf(ParamError)
      expect(bad({ b: 'bool' }, {})).toBeInstanceOf(ParamError)
      expect(validateParams({ b: 'bool?' }, {})).toEqual({ b: null })
    })
  })

  describe('list', () => {
    const schema: ParamSchema = { ids: { list: 'string', max: 2 } }
    it('checks the items and the length', () => {
      expect(validateParams(schema, { ids: ['a', 'b'] })).toEqual({ ids: ['a', 'b'] })
      expect(validateParams(schema, { ids: [] })).toEqual({ ids: [] })
      expect(bad(schema, { ids: ['a', 'b', 'c'] })).toBeInstanceOf(ParamError)
      expect(bad(schema, { ids: ['a', ''] })).toBeInstanceOf(ParamError)
      expect(bad(schema, { ids: 'a' })).toBeInstanceOf(ParamError)
      expect(bad(schema, {})).toBeInstanceOf(ParamError)
    })
  })

  describe('enum', () => {
    const schema: ParamSchema = { dir: { enum: ['in', 'out'] } }
    it('accepts only the listed values', () => {
      expect(validateParams(schema, { dir: 'in' })).toEqual({ dir: 'in' })
      expect(bad(schema, { dir: 'both' })).toBeInstanceOf(ParamError)
      expect(bad(schema, { dir: 1 })).toBeInstanceOf(ParamError)
    })
  })
})

describe('visible', () => {
  it('writes the rule once, with a fallback to published', () => {
    expect(visible('s')).toBe("($drafts OR coalesce(s.state, 'published') = 'published')")
  })

  it('refuses an alias that is not a plain variable', () => {
    expect(() => visible('s) OR (1=1')).toThrow()
    expect(() => visible('')).toThrow()
  })
})

describe('usedParams', () => {
  it('lists the $names, once each, without the reserved ones', () => {
    expect(usedParams('MATCH (s {id: $id}) WHERE $drafts AND s.n = $n AND s.m = $id RETURN s')).toEqual(['id', 'n'])
  })
})

describe('defineQueries', () => {
  const def = { access: 'public', params: {}, cypher: 'RETURN 1' } as const

  it('prefixes the area to every name', () => {
    const q = defineQueries('source', { byId: def, sections: def })
    expect(Object.keys(q)).toEqual(['source.byId', 'source.sections'])
    expect(q['source.byId'].name).toBe('source.byId')
  })

  it('refuses a badly formed area or name', () => {
    expect(() => defineQueries('Source', { a: def })).toThrow()
    expect(() => defineQueries('source', { 'by-id': def })).toThrow()
    expect(() => defineQueries('source', { ById: def })).toThrow()
  })
})
