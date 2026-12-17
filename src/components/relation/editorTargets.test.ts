import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useAuth.ts', () => ({ ensureUser: vi.fn(), currentRole: vi.fn() }))
vi.mock('@/composables/useNeo4j.ts', () => ({ readQuery: vi.fn() }))

const { currentRole, ensureUser } = await import('@/composables/useAuth.ts')
const { readQuery } = await import('@/composables/useNeo4j.ts')
const { pickerTargets } = await import('./editorTargets.ts')

const options = [{ slug: 'a', name: 'A' }]

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(ensureUser).mockResolvedValue(null)
  vi.mocked(readQuery).mockResolvedValue(options)
})

describe('pickerTargets: the options of a relation editor', () => {
  it.each(['editor', 'admin'])('are read by name for %s', async (role) => {
    vi.mocked(currentRole).mockReturnValue(role as never)
    expect(await pickerTargets('picker.persons')()).toEqual(options)
    expect(vi.mocked(readQuery)).toHaveBeenCalledWith('picker.persons')
  })

  it.each([null, 'pending', 'denied'])('are not asked for by a visitor (%s): an empty list and no request', async (role) => {
    vi.mocked(currentRole).mockReturnValue(role as never)
    expect(await pickerTargets('picker.persons')()).toEqual([])
    expect(vi.mocked(readQuery)).not.toHaveBeenCalled()
  })

  it('waits for the role before it decides', async () => {
    const order: string[] = []
    vi.mocked(ensureUser).mockImplementation(() => { order.push('role'); return Promise.resolve(null) })
    vi.mocked(currentRole).mockImplementation(() => { order.push('check'); return 'editor' })
    await pickerTargets('picker.units')()
    expect(order).toEqual(['role', 'check'])
  })
})
