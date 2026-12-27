import { ref, watch } from 'vue'
import { authFetch } from '@/composables/useAuth.ts'
import type { RunSummary } from '@/utils/analysisRun.ts'

/** The analysis runs, all of them or one outline's (#618). A late answer for a page just left is dropped. */
export function useAnalysisRuns(outline: () => string | null = () => null) {
  const runs    = ref<RunSummary[]>([])
  const loading = ref(true)
  const error   = ref<string | null>(null)

  watch(outline, async (slug) => {
    runs.value = []
    error.value = null
    loading.value = true
    try {
      const res = await authFetch(`/api/admin/proposals/runs${slug === null ? '' : `?outline=${encodeURIComponent(slug)}`}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = await res.json() as { runs: RunSummary[] }
      if (slug === outline()) runs.value = body.runs
    } catch (e) {
      if (slug === outline()) error.value = (e as Error).message
    } finally {
      if (slug === outline()) loading.value = false
    }
  }, { immediate: true })

  return { runs, loading, error }
}
