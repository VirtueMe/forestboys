import { describe, it, expect } from 'vitest'
import { inferKind, parseKind, parseKinds, roleFits } from './transportKind.ts'

describe('roleFits', () => {
  it('lets any role through when the transport has no kind', () => {
    expect(roleFits(['aircraft'], null)).toBe(true)
    expect(roleFits(['aircraft'], undefined)).toBe(true)
  })
  it('lets a role without kinds go on any transport', () => {
    expect(roleFits([], 'vessel')).toBe(true)
    expect(roleFits(null, 'aircraft')).toBe(true)
  })
  it('checks the kind against the role', () => {
    expect(roleFits(['aircraft'], 'aircraft')).toBe(true)
    expect(roleFits(['aircraft'], 'vessel')).toBe(false)
    expect(roleFits(['aircraft', 'vessel'], 'vessel')).toBe(true)
  })
})

describe('parseKind / parseKinds', () => {
  it('reads a kind, and clears it on empty', () => {
    expect(parseKind('vessel')).toEqual({ kind: 'vessel' })
    expect(parseKind('')).toEqual({ kind: null })
    expect(parseKind(null)).toEqual({ kind: null })
    expect(parseKind('tank')).toHaveProperty('error')
  })
  it('reads a list of kinds, deduplicated', () => {
    expect(parseKinds(['aircraft', 'aircraft'])).toEqual({ list: ['aircraft'] })
    expect(parseKinds(undefined)).toEqual({ list: [] })
    expect(parseKinds('aircraft')).toHaveProperty('error')
    expect(parseKinds(['tank'])).toHaveProperty('error')
  })
})

describe('inferKind', () => {
  it.each([
    ['Four-engined heavy bomber', 'aircraft'],
    ['Avro Lancaster long range heavy bomber', 'aircraft'],
    ['Stirling IV', 'aircraft'],
    ['B-24H', 'aircraft'],
    ['Flying boat Catalina Mk I', 'aircraft'],
    ['Fixed wing multi engine', 'aircraft'],
    ['Jagerfly', 'aircraft'],
    ['British passenger plane', 'aircraft'],
    ['Fiskefartøy', 'vessel'],
    ['Motor Torpedo Boat of the Fairmile D class', 'vessel'],
    ['Destroyer', 'vessel'],
    ['Slepebåt', 'vessel'],
    ['Unterseeboot', 'vessel'],
    ['One-man British midget submarine', 'vessel'],
    ['Light cruicer', 'vessel'],
    ['Aircraft carrier', 'vessel'],
    ['Hangarskip', 'vessel'],
    ['Passenger / Cargo Ship', 'vessel'],
    ['Motorlauncher', 'vessel'],
    ['Patruljefartøy', 'vessel'],
    ['Hardangerkutter', 'vessel'],
    ['Fregatt', 'vessel'],
  ])('%s → %s', (type, kind) => {
    expect(inferKind(type)).toBe(kind)
  })

  it('leaves the unclear ones alone', () => {
    expect(inferKind('Transport/Passenger')).toBeNull()
    expect(inferKind('Troop transport')).toBeNull()
    expect(inferKind('Jager')).toBeNull()
    expect(inferKind('')).toBeNull()
    expect(inferKind(null)).toBeNull()
  })
})
