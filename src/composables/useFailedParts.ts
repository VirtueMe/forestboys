/**
 * useFailedParts — what the page's load could not fetch (#514), for the components below `DetailPage`.
 *
 *   DetailPage:  provideFailedParts(() => props.failedParts)
 *   below it:    const { failed, incomplete } = useFailedParts()
 *
 * A part that failed comes back empty, and an empty list means «nothing there» to every component that draws it. So what is
 * drawn from a failed part must not claim to be empty (`PartEmpty`), and nothing may be saved from it (`AdminViewTabs` shuts
 * the edit mode): an editor who adds one item to a list that failed to load and saves could replace the real list with it.
 *
 * Outside a `DetailPage` (the event and outline pages, a proposal preview) nothing is provided and nothing has failed.
 */
import { computed, inject, provide } from 'vue'
import type { ComputedRef, InjectionKey } from 'vue'

const FailedPartsKey: InjectionKey<ComputedRef<string[]>> = Symbol('failedParts')

export function provideFailedParts(parts: () => string[] | undefined): ComputedRef<string[]> {
  const failed = computed(() => parts() ?? [])
  provide(FailedPartsKey, failed)
  return failed
}

export function useFailedParts() {
  const failed = inject(FailedPartsKey, computed<string[]>(() => []))
  const incomplete = computed(() => failed.value.length > 0)
  return { failed, incomplete }
}
