import { describe, it, expect } from 'vitest'
import { hashForTab, tabFromHash } from './tabHash.ts'
import { eventHash } from '../composables/useEventsContext.ts'

describe('tabFromHash', () => {
  it('names the edit and history tabs only', () => {
    expect(tabFromHash('#edit')).toBe('edit')
    expect(tabFromHash('#history')).toBe('history')
    expect(tabFromHash('')).toBeNull()
    expect(tabFromHash('#new')).toBeNull()
    expect(tabFromHash('#proposal=abc')).toBeNull()
    expect(tabFromHash('#operation-gunnerside')).toBeNull()
  })
})

describe('hashForTab', () => {
  it('names the clicked tab', () => {
    expect(hashForTab('edit', '')).toBe('#edit')
    expect(hashForTab('history', '#edit')).toBe('#history')
    expect(hashForTab('preview', '#history')).toBe('')
    expect(hashForTab('edit', '#proposal=abc')).toBe('#edit')
  })

  it('keeps the proposal hash on the proposals tab', () => {
    expect(hashForTab('proposals', '#proposal=abc')).toBe('#proposal=abc')
    expect(hashForTab('proposals', '#edit')).toBe('')
  })

  it('leaves an event name and #new alone', () => {
    expect(hashForTab('edit', '#operation-gunnerside')).toBeNull()
    expect(hashForTab('preview', '#new')).toBeNull()
  })
})

describe('eventHash', () => {
  it('does not read a tab name as an event', () => {
    expect(eventHash('#edit')).toBe('')
    expect(eventHash('#history')).toBe('')
    expect(eventHash('#operation-gunnerside')).toBe('operation-gunnerside')
  })
})
