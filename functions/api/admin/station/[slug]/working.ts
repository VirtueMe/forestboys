/** The saved, unpublished edits of a Station: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('station')
export const onRequestDelete = workingDelete('station')
