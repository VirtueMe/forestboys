/** PATCH /api/admin/operation/:slug/incidents — save the Incidents an Operation contains to its working copy. Body: { incidents: [{ incidentSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventIncidents', listOf('incidents', 'incidentSlug', 'Incident'))
