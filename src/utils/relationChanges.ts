/**
 * A working copy's relation changes as the server sends them to the editor's page (#539). Types only, and free of the
 * page's own, as the functions read them too.
 */

export type RelationList = 'memberships' | 'attendances' | 'operations' | 'incidents' | 'stays' | 'ranks'

export interface LinkChange {
  list:       RelationList
  action:     'add' | 'change' | 'remove'
  /** As the list names its target: a slug, or `<kind>:<slug>` for a place. */
  targetSlug: string
  targetName: string
  edgeId:     string | null
  /** The entry's fields as they would be. */
  fields: {
    role?:       string | null
    startDate?:  string | null
    endDate?:    string | null
    passed?:     boolean | null
    acting?:     boolean
    sourceRefs?: string[]
    state?:      string | null
  }
}

export interface NoteChange<Section = unknown> {
  list:     RelationList
  /** The link's id where the list has them, else the target's slug. */
  key:      string
  sections: Section[]
}
