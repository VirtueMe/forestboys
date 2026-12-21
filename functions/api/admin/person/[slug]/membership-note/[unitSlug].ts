/**
 * PATCH /api/admin/person/:slug/membership-note/:unitSlug — replace-all the note for one (person, Unit) pair:
 * (Person)-[:HAS_MEMBERSHIP_NOTE]->(Description)-[:ABOUT_UNIT]->(Unit). See functions/_lib/entity-note.ts.
 */

import { entityNoteHandler } from '~/_lib/entity-note.ts'

export const onRequestPatch = entityNoteHandler({
  ownerLabel: 'Person', noteEdge: 'HAS_MEMBERSHIP_NOTE', aboutEdge: 'ABOUT_UNIT', targetLabel: 'Unit', idKind: 'membership', param: 'unitSlug',
})
