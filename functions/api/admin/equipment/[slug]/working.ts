/** The saved, unpublished edits of an EquipmentType: read, discard, undo one (functions/_lib/working-endpoints.ts). */

import { workingDelete, workingGet } from '~/_lib/working-endpoints.ts'

export const onRequestGet = workingGet('equipment')
export const onRequestDelete = workingDelete('equipment')
