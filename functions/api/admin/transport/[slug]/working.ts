/** The saved, unpublished edits of a Transport: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('transport')
export const onRequestDelete = workingDelete('transport')
