/**
 * One status filter for every list an editor sees (#373). The choice is shared by the lists, so «only drafts» stays
 * while moving from the registre to the map. A visitor has no drafts and no filter: `active` is `all` for them, whatever was chosen.
 */
import { computed, ref } from 'vue'
import { useAuth } from './useAuth.ts'
import { applyDraftFilter, type DraftFilter } from '../utils/draftFilter.ts'
import type { EntityState } from '../types/idb.ts'

const chosen = ref<DraftFilter>('all')

/** `changes`: the list marks edits waiting (#543). One that does not shows everything when «Endret» is chosen. */
export function useDraftFilter({ changes = false }: { changes?: boolean } = {}) {
  const { user } = useAuth()
  const available = computed(() => user.value?.role === 'admin' || user.value?.role === 'editor')
  const active    = computed<DraftFilter>(() =>
    !available.value || (chosen.value === 'changed' && !changes) ? 'all' : chosen.value)

  return {
    chosen,
    available,
    active,
    /** True when the filter hides something: the lists then say «Viser X av Y». */
    narrowing: computed(() => active.value !== 'all'),
    apply: <T extends { state?: EntityState; changed?: boolean }>(rows: T[]): T[] => applyDraftFilter(rows, active.value),
    reset: () => { chosen.value = 'all' },
  }
}
