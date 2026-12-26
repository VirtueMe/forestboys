/** A Station's other name, apart from names.ts so that the op types (read by the scripts too) pull in no graph code. */

export const NAME_TYPES = ['former', 'later', 'alias'] as const
export type NameType = typeof NAME_TYPES[number]

/** One name after validation. `id` is null for a name that has none yet. */
export interface CleanName {
  id:         string | null
  value:      string
  type:       NameType
  from:       string | null
  fromAbout:  boolean
  to:         string | null
  toAbout:    boolean
  sourceRefs: string[]
}
