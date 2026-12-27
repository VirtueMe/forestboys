/** PATCH /api/admin/operation/:slug/sub-operations — save an Operation's child Operations to its working copy. Body: { children: [{ operationSlug }] } */

import { eventListHandler, listOf } from '~/_lib/event-save.ts'

const read = listOf('children', 'operationSlug', 'Operation')

export const onRequestPatch = eventListHandler('eventSubOperations', (body, slug) => {
  const links = read(body)
  return typeof links !== 'string' && links.some(l => l.slug === slug) ? 'An Operation cannot be its own child' : links
})
