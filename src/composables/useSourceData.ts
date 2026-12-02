/**
 * useSourceData — Neo4j data layer for one Source. A Source has no page of
 * its own (/admin/sources lists them): this backs SourcePreviewBody, which
 * the review preview renders (via useProposalSourceData).
 *
 * Keyed by `id`, not `slug`. Description: sections via HAS_CONTENT.
 * Referrers: (x)-[:REFERENCED_IN]->(source).
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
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

  async function loadSource(id: string): Promise<void> {
    try {
      const [rows, sectionRows, referrerRows] = await Promise.all([
        readQuery<SourceNode>('source.byId', { id }),
        readQuery<{ order: number | null; content: string | null }>('source.sections', { id }),
        readQuery<SourceReferrer>('source.referrers', { id }),
      ])
      source.value        = rows[0] ?? null
      savedSections.value = sectionRows.map(r => ({
        order: r.order ?? 1, content: r.content ?? '[]', citations: [], sourcedFrom: null,
      }))
      referrers.value     = referrerRows
    } catch (err) {
      console.error('[useSourceData] load failed:', err)
      source.value = null
    }
  }

  return { source, savedSections, referrers, loadSource, resetSource }
}
