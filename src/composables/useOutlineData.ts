/**
 * useOutlineData — Neo4j data layer for an Outline detail page.
 *
 * Same shape as usePersonData / useUnitData / etc.: returns reactive
 * refs the page binds to, plus `loadOutline(slug)` and `resetOutline()`
 * the page calls from its DetailPage / inject-driven render.
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { ExternalRef } from '@/components/person/PersonExternalRefs.vue'

export interface OutlineNode {
  slug:          string
  canonicalName: string
  sanityRev:     string | null
}

export interface OutlineMention {
  slug: string
  name: string
}

/** A link of the outline: a Source it is REFERENCED_IN (Sanity's `links`, brought in by the link sync). */
export type OutlineExternalRef = ExternalRef

interface SectionRow { order: number | null; content: string | null }

function rowToSection(r: SectionRow): Section {
  return {
    order:       r.order ?? 1,
    content:     r.content ?? '[]',
    citations:   [],
    sourcedFrom: null,
  }
}

export function useOutlineData() {
  const outline       = ref<OutlineNode | null>(null)
  const savedSections = ref<Section[]>([])
  const mentions      = ref<OutlineMention[]>([])
  const externalRefs  = ref<OutlineExternalRef[]>([])
  const galleryImages = ref<SlideImage[]>([])

  function resetOutline() {
    outline.value       = null
    savedSections.value = []
    mentions.value      = []
    externalRefs.value  = []
    galleryImages.value = []
  }

  async function loadOutline(slug: string): Promise<void> {
    if (slug === 'new') {
      outline.value = { slug: '', canonicalName: '', sanityRev: null }
      return
    }
    const [outlineRows, descRows, mentionRows, refRows, imageRows] = await Promise.all([
      readQuery<OutlineNode>('outline.bySlug', { slug }),
      readQuery<SectionRow>('outline.sections', { slug }),
      readQuery<OutlineMention>('outline.mentions', { slug }),
      readQuery<OutlineExternalRef>('outline.references', { slug }),
      readQuery<{ url: string; caption: string | null }>('outline.gallery', { slug }),
    ])
    outline.value       = outlineRows[0] ?? null
    savedSections.value = descRows.map(rowToSection)
    mentions.value      = mentionRows
    externalRefs.value  = refRows

    const seen = new Set<string>()
    galleryImages.value = imageRows
      .filter(r => !!r.url && !seen.has(r.url) && seen.add(r.url))
      .map(r => ({ url: r.url, caption: r.caption }))
  }

  return {
    outline,
    savedSections,
    mentions,
    externalRefs,
    galleryImages,
    loadOutline,
    resetOutline,
  }
}
