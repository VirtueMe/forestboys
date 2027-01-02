/**
 * The history of a page (#520): one revision per publish, a full snapshot of its content, kept in R2 beside the working
 * copies under `revisions/<kind>/<id>/<timestamp>.json`. Keyed by the page's permanent `id`, so a rename moves nothing.
 * Relations, images and sources are not in the snapshot: a changed link is a line in the revision.
 */

import type { WorkingKind } from './workingCopy.ts'

export const REVISION_PREFIX = 'revisions/'

export const revisionPrefix = (kind: WorkingKind, id: string) => `${REVISION_PREFIX}${kind}/${encodeURIComponent(id)}/`
export const revisionKey = (kind: WorkingKind, id: string, at: string) => `${revisionPrefix(kind, id)}${at}.json`

/** What made it: a publish from an editor, an accepted bundle, a restore, or the content as it was before the first of these. */
export type RevisionChannel = 'editor' | 'bundle' | 'restore' | 'initial'

export interface RevisionSection {
  order:         number
  /** Links to pages are by id, as in a working copy. */
  content:       string
  citations:     { inline: boolean; sourceId: string }[]
  sourcedFromId: string | null
}

export interface RevisionContent {
  props:    Record<string, unknown>
  sections: RevisionSection[]
  /** A station's other names; empty for the other kinds. */
  names:    Record<string, unknown>[]
}

export interface RevisionLink { action: 'add' | 'remove'; type: string; other: string; name: string }

export interface RevisionSummary {
  at:        string
  actor:     string
  channel:   RevisionChannel
  state:     'draft' | 'published'
  summary:   string
  bundleId?: string
}

export interface Revision extends RevisionSummary, RevisionContent {
  schemaVersion: 1
  kind:    WorkingKind
  id:      string
  actorId: string
  links:   RevisionLink[]
}
