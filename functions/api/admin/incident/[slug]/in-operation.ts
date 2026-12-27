/** PATCH /api/admin/incident/:slug/in-operation — save the Operation that contains an Incident to its working copy. Body: { operationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('incidentOperation', slotOf('operationSlug', 'Operation'))
