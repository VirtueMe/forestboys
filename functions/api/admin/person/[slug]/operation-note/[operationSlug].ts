/**
 * PATCH /api/admin/person/:slug/operation-note/:operationSlug — replace-all the note for one (person, Operation) pair:
 * (Person)-[:HAS_OPERATION_NOTE]->(Description)-[:ABOUT_OPERATION]->(Operation). See functions/_lib/entity-note.ts.
 */

import { entityNoteHandler } from '~/_lib/entity-note.ts'

export const onRequestPatch = entityNoteHandler({
  ownerLabel: 'Person', noteEdge: 'HAS_OPERATION_NOTE', aboutEdge: 'ABOUT_OPERATION', targetLabel: 'Operation', idKind: 'operation', param: 'operationSlug',
})
