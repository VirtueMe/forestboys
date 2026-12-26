/**
 * The publication state of the pages an editor has open (#373): the edit header's PublishControl reads and changes it,
 * and the marker under the page's title shows it (#522).
 */
import { reactive } from 'vue'
import type { EntityState } from '@/types/idb.ts'

export const entityStates = reactive(new Map<string, EntityState>())

export const stateKey = (kind: string, slug: string) => `${kind}/${slug}`
