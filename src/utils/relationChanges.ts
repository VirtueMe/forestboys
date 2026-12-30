/**
 * A working copy's relation changes as the server sends them to the editor's page (#539). Types only, and free of the
 * page's own, as the functions read them too.
 */

/** A person's lists, a unit's (its members and attendees) an event's, a transport's and a piece of equipment's. */
export type RelationList = 'memberships' | 'attendances' | 'operations' | 'incidents' | 'stays' | 'ranks' | 'members' | 'attendees' | 'crew' | 'paired' | EventList

/** An event's lists. */
export type EventList = 'people' | 'units' | 'organizations' | 'subOperations' | 'opIncidents' | 'fromLocation' | 'toLocation' | 'fromStation' | 'toStation' | 'transport' | 'subIncidents' | 'inOperation' | 'atLocation' | 'atStation'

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

/** One thing that differs from the published version, as the page marks it. */
export interface Change {
  /** What undoing it sends back. */
  key:       string
  /** Where on the page it is marked. */
  at:        'field' | 'description' | 'rank' | 'names' | RelationList
  /** The field's name, or the row: the link's id where the list has them, else the target's slug. */
  target?:   string
  action:    'add' | 'change' | 'remove'
  /** What it is about, in words: a page's name, a section. */
  label:     string
  /** The published value, as text; null when there was none. */
  published: string | null
  by:        { name: string; at: string } | null
}
