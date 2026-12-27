/** PATCH /api/admin/incident/:slug/persons — save the people of an Incident to its working copy. Body: { persons: [{ personSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('incidentPeople', listOf('persons', 'personSlug', 'Person'))
