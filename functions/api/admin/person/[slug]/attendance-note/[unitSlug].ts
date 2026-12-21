/**
 * PATCH /api/admin/person/:slug/attendance-note/:unitSlug — replace-all the note for one (person, Unit) pair:
 * (Person)-[:HAS_ATTENDANCE_NOTE]->(Description)-[:ABOUT_UNIT]->(Unit). See functions/_lib/entity-note.ts.
 */

import { entityNoteHandler } from '~/_lib/entity-note.ts'

export const onRequestPatch = entityNoteHandler({
  ownerLabel: 'Person', noteEdge: 'HAS_ATTENDANCE_NOTE', aboutEdge: 'ABOUT_UNIT', targetLabel: 'Unit', idKind: 'attendance', param: 'unitSlug',
})
