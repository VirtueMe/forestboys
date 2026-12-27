/** PATCH /api/admin/operation/:slug/from-station — save the one Station an Operation departs from to its working copy. Body: { stationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventFromStation', slotOf('stationSlug', 'Station'))
