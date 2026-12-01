import { describe, expect, it } from 'vitest'
import { crewByEvent } from './transportEventCrew.ts'

const row = (eventSlug: string, personSlug: string) => ({ eventSlug, personSlug, personName: personSlug, role: null })

describe('crewByEvent', () => {
  it('groups the rows by event and keeps their order', () => {
    const out = crewByEvent([row('a', 'ola'), row('b', 'kari'), row('a', 'per')])
    expect([...out.keys()]).toEqual(['a', 'b'])
    expect(out.get('a')!.map(r => r.personSlug)).toEqual(['ola', 'per'])
  })
})
