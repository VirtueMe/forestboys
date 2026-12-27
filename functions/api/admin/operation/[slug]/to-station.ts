/** PATCH /api/admin/operation/:slug/to-station — save the one Station an Operation goes to, to its working copy. Body: { stationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventToStation', slotOf('stationSlug', 'Station'))
