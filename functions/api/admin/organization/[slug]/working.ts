/** The saved, unpublished edits of an Organization: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('organization')
export const onRequestDelete = workingDelete('organization')
