/** PATCH /api/admin/incident/:slug/at-location — save the one Location an Incident happened at to its working copy. Body: { locationSlug: string | null } */

import { eventListHandler, slotOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('incidentAtLocation', slotOf('locationSlug', 'Location'))
