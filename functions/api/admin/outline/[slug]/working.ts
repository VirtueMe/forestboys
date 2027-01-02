/** The saved, unpublished edits of an Outline: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('outline')
export const onRequestDelete = workingDelete('outline')
