/**
 * The working copy of a place's page (#585): asked for when an editor loads the page, or as soon as who is signed in is
 * known, and laid over what was published.
 */
import { watch } from 'vue'
import { mayEdit } from './useAuth.ts'
import { useWorkingCopy, type WorkingView } from './useWorkingCopy.ts'
import type { WorkingKind } from '@/utils/workingCopy.ts'

/** `enabled: false` leaves the saved, unpublished edits out: a proposal preview shows the published page. */
export function usePageWorking(kind: WorkingKind, lay: (view: WorkingView) => void, ready: () => boolean, enabled: boolean) {
  const working = useWorkingCopy(kind)
  let shown = ''

  watch(mayEdit, async (may) => {
    const slug = shown
    if (!may || !enabled || !ready() || !slug || working.state.slug === slug) return
    try {
      const view = await working.load(slug)
      if (shown === slug) lay(view)
    } catch (e) {
      console.error(`[usePageWorking] ${kind}`, e)
    }
  })

  const ask = () => Promise.allSettled([working.load(shown)])

  /**
   * Start a page: ask alongside the rest of its queries. Returns what lays the copy once the page is there; call it last.
   * A copy that did not load is named in `failed`, which shuts editing: a save would be made from the published page.
   */
  function begin(slug: string): (failed: string[]) => Promise<void> {
    shown = slug
    const early = enabled && mayEdit() ? ask() : null
    return async (failed) => {
      // Who is signed in may have become known while the queries ran, before there was a page for the watch to act on.
      const late = !early && enabled && mayEdit() ? ask() : early
      if (!late) return
      const [view] = await late
      // The reader may have gone on to another page.
      if (shown !== slug) return
      if (view.status === 'fulfilled') lay(view.value)
      else failed.push('lagrede endringer')
    }
  }

  function reset() {
    working.reset()
    shown = ''
  }

  return { working, begin, reset }
}
