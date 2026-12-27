/**
 * What a detail page with a working copy does around it (#601): read the page again after publish or discard, mark the
 * saved changes with their undo, and keep the page's other buttons from publishing over them. Call it in the page's
 * `setup`; the data layer's part is `useWorkingCopy`.
 */
import { computed, inject, onActivated, onDeactivated, provide, ref, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { provideChangeMarks } from './useChangeMarks.ts'
import { PublishElsewhereKey } from './publishElsewhere.ts'
import { ProposalPreviewKey } from './proposalDataInjection.ts'
import type { WorkingCopyHandle } from './useWorkingCopy.ts'

interface Page {
  working:    WorkingCopyHandle
  /** The route of the page, without the slug: `/station`. */
  pathPrefix: string
  /** The slug the page shows now. */
  slug:       () => string | undefined
  /** The page's `DetailPage`. */
  detail:     Readonly<Ref<{ refresh(): Promise<void> } | null>>
}

export function useWorkingPage({ working, pathPrefix, slug, detail }: Page) {
  const route  = useRoute()
  const router = useRouter()
  /** A proposal's preview shows the published page: nothing of the working copy is on it. */
  const isProposalPreview = inject(ProposalPreviewKey, false)

  /** Remounts the header after a publish, which may have published a draft. */
  const published = ref(0)
  // Pages are kept alive, so an answer can arrive for one that has been left (#602). Moving then would pull the reader
  // back, so it waits until the page is shown again.
  let shown  = true
  let missed: [from: string, now: string] | null = null
  onActivated(() => {
    shown = true
    if (missed) void follow(...missed)
    missed = null
  })
  onDeactivated(() => { shown = false })
  // A slug that changes makes `DetailPage` read the page again itself. One that does not (`/map/<slug>`) leaves it to us.
  watch(slug, () => { missed = null }, { flush: 'sync' })

  async function follow(from: string, now: string) {
    if (slug() !== from) return
    // Publishing may have given the page a new address.
    if (now !== from) await router.replace({ path: `${pathPrefix}/${now}`, query: route.query, hash: route.hash })
    else await detail.value?.refresh()
  }

  async function onWorkingDone(from: string, now: string) {
    published.value++
    if (shown) await follow(from, now)
    else missed = [from, now]
  }

  provide(PublishElsewhereKey, computed(() => !isProposalPreview && working.state.pending))

  provideChangeMarks({
    changes: () => isProposalPreview ? [] : working.state.changes,
    async undo(key) {
      const refused = await working.undo(key)
      // Someone else's save refuses the undo: the page then shows theirs.
      if (!refused || refused.moved) await detail.value?.refresh()
      return refused?.error ?? null
    },
  })

  return { isProposalPreview, published, onWorkingDone }
}
