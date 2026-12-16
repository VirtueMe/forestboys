import { describe, expect, it } from 'vitest'
import { backfillQuery, countQuery, problems, summarise } from './entity-state-backfill.ts'
import { ENTITY_STATE_KINDS } from '../../src/utils/entityState.ts'

const row = (kind: string, total: number, none: number, draft = 0, other = 0) => ({ kind, total, none, published: total - none - draft - other, draft, other })

describe('entity state backfill', () => {
  it('only ever sets a node that has no state at all', () => {
    expect(backfillQuery('Person')).toContain('WHERE n.state IS NULL')
    expect(backfillQuery('Person')).toContain("SET n.state = 'published'")
  })

  it('takes the label from the fixed list, quoted', () => {
    for (const kind of ENTITY_STATE_KINDS) expect(countQuery(kind)).toContain(`(n:\`${kind}\`)`)
  })

  it('never lists a part of an entity, whose `state` means something else', () => {
    for (const part of ['CrewAssignment', 'Description', 'Name', 'SlugAlias', 'Rank', 'Role', 'Comment', 'Activity']) {
      expect(ENTITY_STATE_KINDS).not.toContain(part)
    }
  })

  it('counts none, published, draft and other per kind', () => {
    expect(summarise({ Person: { '(none)': 2, published: 5, draft: 1, weird: 3 } })).toEqual([
      { kind: 'Person', total: 11, none: 2, published: 5, draft: 1, other: 3 },
    ])
  })

  it('reports a kind still without a state, a total or a draft count that moved', () => {
    expect(problems([row('Person', 3, 3)], [row('Person', 3, 1)])).toEqual(['Person: 1 still without a state'])
    expect(problems([row('Person', 3, 3)], [row('Person', 4, 0)])).toEqual(['Person: 3 nodes before, 4 after'])
    expect(problems([row('Person', 3, 3)], [row('Person', 3, 0, 1)])).toEqual(['Person: drafts changed from 0 to 1'])
    expect(problems([row('Person', 3, 3)], [row('Person', 3, 0, 0, 1)])).toEqual(['Person: «other» changed from 0 to 1'])
    expect(problems([row('Person', 3, 3)], [row('Person', 3, 0)])).toEqual([])
  })
})
