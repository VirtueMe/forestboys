/**
 * PATCH /api/admin/person/:slug/incident-note/:incidentSlug — replace-all the note for one (person, Incident) pair:
 * (Person)-[:HAS_INCIDENT_NOTE]->(Description)-[:ABOUT_INCIDENT]->(Incident). See functions/_lib/entity-note.ts.
 */

import { entityNoteHandler } from '~/_lib/entity-note.ts'

export const onRequestPatch = entityNoteHandler({
  ownerLabel: 'Person', noteEdge: 'HAS_INCIDENT_NOTE', aboutEdge: 'ABOUT_INCIDENT', targetLabel: 'Incident', idKind: 'incident', param: 'incidentSlug',
})
