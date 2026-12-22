/**
 * useSourceData — Neo4j data layer for one Source: the page /source/:slug and
 * the review preview (via useProposalSourceData).
 *
 * Keyed by `id`, not `slug`. Description: sections via HAS_CONTENT.
 * Referrers: (x)-[:REFERENCED_IN]->(source).
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import type { Section } from '@/components/SectionsEditor.vue'

export interface SourceNode {
  id:             string
  title:          string | null
  type:           string | null
  url:            string | null
  authorFreeText: string | null
  publishedDate:  string | null
}

export interface SourceReferrer { kind: string; key: string; name: string }

export function useSourceData() {
  const source        = ref<SourceNode | null>(null)
  const savedSections = ref<Section[]>([])
  const referrers     = ref<SourceReferrer[]>([])

  function resetSource() {
    source.value        = null
    savedSections.value = []
    referrers.value     = []
  }

  /** Throws when the Source itself could not be read; returns the names of the parts that failed (#514). */
  async function loadSource(id: string): Promise<string[]> {
    const [rowS, sectionS, referrerS] = await Promise.allSettled([
      readQuery<SourceNode>('source.byId', { id }),
      readQuery<{ order: number | null; content: string | null }>('source.sections', { id }),
      readQuery<SourceReferrer>('source.referrers', { id }),
    ])
    const rows   = core(rowS)
    const failed: string[] = []
    const part   = partsOf(failed)
    source.value        = rows[0] ?? null
    savedSections.value = part(PART.description, sectionS, []).map(r => ({
      order: r.order ?? 1, content: r.content ?? '[]', citations: [], sourcedFrom: null,
    }))
    referrers.value     = part('referanser', referrerS, [])
    return failed
  }

  return { source, savedSections, referrers, loadSource, resetSource }
}
