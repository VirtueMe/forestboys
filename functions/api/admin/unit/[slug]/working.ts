/** The saved, unpublished edits of a Unit: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('unit')
export const onRequestDelete = workingDelete('unit')
