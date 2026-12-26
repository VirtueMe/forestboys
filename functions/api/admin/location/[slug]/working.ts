/** The saved, unpublished edits of a Location: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('location')
export const onRequestDelete = workingDelete('location')
