/** PATCH /api/admin/operation/:slug/from-location — save the one Location an Operation departs from to its working copy. Body: { locationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventFromLocation', slotOf('locationSlug', 'Location'))
