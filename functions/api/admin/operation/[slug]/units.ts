/**
 * PATCH /api/admin/operation/:slug/units — save the Units that took part in an Operation to its working copy.
 * Body: { units: [{ unitSlug }] }
 *
 * They are not necessarily of the orchestrating organisation (an RAF squadron flying for SOE, a Wehrmacht unit pursuing).
 */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventUnits', listOf('units', 'unitSlug', 'Unit'))
