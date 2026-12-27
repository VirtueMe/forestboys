/** PATCH /api/admin/operation/:slug/to-location — save the one Location an Operation goes to, to its working copy. Body: { locationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventToLocation', slotOf('locationSlug', 'Location'))
