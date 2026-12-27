/** PATCH /api/admin/incident/:slug/sub-incidents — save an Incident's child Incidents to its working copy. Body: { children: [{ incidentSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

const read = listOf('children', 'incidentSlug', 'Incident')

export const onRequestPatch = eventListHandler('incidentSubs', (body, slug) => {
  const links = read(body)
  return typeof links !== 'string' && links.some(l => l.slug === slug) ? 'An Incident cannot be its own child' : links
})
