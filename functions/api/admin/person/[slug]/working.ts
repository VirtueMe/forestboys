/** The saved, unpublished edits of a Person: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('person')
export const onRequestDelete = workingDelete('person')
