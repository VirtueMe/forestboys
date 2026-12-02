import { describe, expect, it } from 'vitest'
import { parseAttended, parseRoleKinds } from './role-scopes.ts'

describe('parseAttended', () => {
  it('is false when absent', () => {
    expect(parseAttended(undefined, ['membership'])).toEqual({ attended: false })
    expect(parseAttended(null, ['stationed'])).toEqual({ attended: false })
  })

  it('accepts true for a role in the stationed scope', () => {
    expect(parseAttended(true, ['stationed'])).toEqual({ attended: true })
    expect(parseAttended(true, ['membership', 'stationed'])).toEqual({ attended: true })
  })

  it('accepts false anywhere', () => {
    expect(parseAttended(false, ['membership'])).toEqual({ attended: false })
  })

  it('refuses true without the stationed scope', () => {
    expect(parseAttended(true, ['membership'])).toHaveProperty('error')
  })

  it.each(['yes', 1, 'true', {}])('refuses %j', (v) => {
    expect(parseAttended(v, ['stationed'])).toHaveProperty('error')
  })
})

describe('parseRoleKinds', () => {
  it('is empty when absent: the role fits any transport', () => {
    expect(parseRoleKinds(undefined, ['crew'])).toEqual({ kinds: [] })
    expect(parseRoleKinds(null, ['membership'])).toEqual({ kinds: [] })
  })

  it('accepts kinds for a role in the crew scope', () => {
    expect(parseRoleKinds(['aircraft'], ['crew'])).toEqual({ kinds: ['aircraft'] })
    expect(parseRoleKinds(['aircraft', 'vessel', 'aircraft'], ['membership', 'crew'])).toEqual({ kinds: ['aircraft', 'vessel'] })
  })

  it('refuses kinds without the crew scope', () => {
    expect(parseRoleKinds(['vessel'], ['membership'])).toHaveProperty('error')
    expect(parseRoleKinds([], ['membership'])).toEqual({ kinds: [] })
  })

  it.each(['vessel', ['tank'], [1], {}])('refuses %j', (v) => {
    expect(parseRoleKinds(v, ['crew'])).toHaveProperty('error')
  })
})
