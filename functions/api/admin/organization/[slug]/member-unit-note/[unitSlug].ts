/**
 * PATCH /api/admin/organization/:slug/member-unit-note/:unitSlug — replace-all the note about one member unit of an organization:
 * (Organization)-[:HAS_MEMBER_UNIT_NOTE]->(Description)-[:ABOUT_UNIT]->(Unit). See functions/_lib/entity-note.ts.
 */

import { entityNoteHandler } from '~/_lib/entity-note.ts'

export const onRequestPatch = entityNoteHandler({
  ownerLabel: 'Organization', noteEdge: 'HAS_MEMBER_UNIT_NOTE', aboutEdge: 'ABOUT_UNIT', targetLabel: 'Unit', idKind: 'member-unit', param: 'unitSlug',
})
