/** PATCH /api/admin/incident/:slug/at-station — save the one Station an Incident happened at to its working copy. Body: { stationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('incidentAtStation', slotOf('stationSlug', 'Station'))
