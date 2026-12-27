/** PATCH /api/admin/operation/:slug/organizations — save who orchestrated an Operation to its working copy. Body: { organizations: [{ organizationSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

export const onRequestPatch = eventListHandler('eventOrganizations', listOf('organizations', 'organizationSlug', 'Organization'))
