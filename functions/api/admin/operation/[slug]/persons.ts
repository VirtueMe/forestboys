/** PATCH /api/admin/operation/:slug/persons — save the people of an Operation to its working copy. Body: { persons: [{ personSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventPeople', listOf('persons', 'personSlug', 'Person'))
