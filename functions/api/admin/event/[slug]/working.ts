/** The saved, unpublished edits of an Operation or Incident: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('event')
export const onRequestDelete = workingDelete('event')
