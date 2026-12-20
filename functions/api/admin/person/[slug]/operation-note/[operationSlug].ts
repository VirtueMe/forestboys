/**
 * PATCH /api/admin/person/:slug/operation-note/:operationSlug — replace-all the note for one (person, Operation) pair:
 * (Person)-[:HAS_OPERATION_NOTE]->(Description)-[:ABOUT_OPERATION]->(Operation). See functions/_lib/person-note.ts.
 */

import { personNoteHandler } from '~/_lib/person-note.ts'

export const onRequestPatch = personNoteHandler({
  noteEdge: 'HAS_OPERATION_NOTE', aboutEdge: 'ABOUT_OPERATION', targetLabel: 'Operation', idKind: 'operation', param: 'operationSlug',
})
