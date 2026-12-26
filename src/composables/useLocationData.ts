/**
 * useLocationData — Neo4j data layer for a Location detail page. Mirror
 * of useStationData.
 *
 * Locations are a leaf kind — slug, canonicalName, lat/lng, optional
 * description sections. The same composable backs the proposal preview
 * (via useProposalLocationData), which only reads `location` and
 * `savedSections`.
 *
 * Relations:
 *  - (e:Incident|Operation)-[:AT|FROM|TO]->(l) — Hendelser
 *  - (:Person)-[:STATIONED_AT]->(l)            — Personer
 *  - (l)-[:HAS_IMAGE]->(:Source)               — Galleri
 *  - (l)-[:REFERENCED_IN]->(:Source)           — Lenker
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { usePageWorking } from './usePageWorking.ts'
import type { WorkingView } from './useWorkingCopy.ts'
import { layRelations } from '@/utils/layRelations.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
import { LocationStaysStrategy } from '@/components/relation/stayStrategies.ts'
import type { EventListItem } from '@/utils/eventList.ts'

export interface LocationNode {
  slug:          string
  canonicalName: string
  lat:           number | null
  lng:           number | null
}

export interface LocationEvent extends EventListItem {
  role: 'at' | 'from' | 'to'
}
export interface LocationExternalRef {
  id: string; title: string | null; url: string;
  type: string; domain: string | null; nbBacked: boolean
}

export interface SectionRow {
  order:     number | null
  content:   string | null
  citations: Array<{
    inline:       boolean | null
    sourceId:     string | null
    sourceTitle:  string | null
    sourceUrl:    string | null
    sourceAuthor: string | null
  }>
  sourcedFrom: {
    id:             string
    title:          string | null
    url:            string | null
    authorFreeText: string | null
    license:        string | null
    attribution:    string | null
  } | null
}

export function rowToSection(r: SectionRow): Section {
  return {
    order:   r.order ?? 1,
    content: r.content ?? '[]',
    citations: (r.citations ?? [])
      .filter(c => c.sourceId)
      .map(c => ({
        inline: c.inline ?? false,
        source: {
          id:             c.sourceId!,
          title:          c.sourceTitle,
          url:            c.sourceUrl,
          authorFreeText: c.sourceAuthor,
        },
      })),
    sourcedFrom: r.sourcedFrom ? { ...r.sourcedFrom } : null,
  }
}

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published location. */
export function useLocationData(options: { working?: boolean } = {}) {
  const location      = ref<LocationNode | null>(null)
  const savedSections = ref<Section[]>([])
  const events        = ref<LocationEvent[]>([])
  const externalRefs  = ref<LocationExternalRef[]>([])
  const galleryImages = ref<SlideImage[]>([])
  const people        = ref<RelationEntry[]>([])

  /** An editor sees the location as it was last saved (#585). */
  function lay(view: WorkingView) {
    if (!location.value) return
    const saved = Object.fromEntries(['canonicalName', 'lat', 'lng']
      .filter(prop => prop in view.props)
      .map(prop => [prop, view.props[prop].to]))
    location.value = { ...location.value, ...saved }
    if (view.sections) savedSections.value = view.sections
    people.value = layRelations(people.value, 'stays', view.links ?? [], view.notes ?? [])
  }
  const { working, begin, reset } = usePageWorking('location', lay, () => !!location.value, options.working !== false)

  function resetLocation() {
    reset()
    location.value      = null
    savedSections.value = []
    events.value        = []
    externalRefs.value  = []
    galleryImages.value = []
    people.value        = []
  }

  async function loadLocation(slug: string): Promise<string[]> {
    if (slug === 'new') {
      location.value = { slug: '', canonicalName: '', lat: null, lng: null }
      return []
    }
    const layCopy = begin(slug)
    // The location query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [rowsS, sectionS, eventS, refS, galleryS, stayS] = await Promise.allSettled([
      readQuery<LocationNode>('location.bySlug', { slug }),
      readQuery<SectionRow>('location.sections', { slug }),
      readQuery<LocationEvent>('location.events', { slug }),
      readQuery<LocationExternalRef>('location.references', { slug }),
      readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string }>('location.gallery', { slug }),
      LocationStaysStrategy.fetchEntries(slug),
    ])
    const rows = core(rowsS)
    const failed: string[] = []
    const part = partsOf(failed)

    savedSections.value = part(PART.description, sectionS, []).map(rowToSection)
    events.value        = part(PART.events, eventS, [])
    people.value        = part(PART.people, stayS, [])
    externalRefs.value  = part(PART.links, refS, [])

    const seen = new Set<string>()
    galleryImages.value = part(PART.gallery, galleryS, [])
      .filter(r => !seen.has(r.url) && seen.add(r.url))
      .map(r => ({
        url:         r.url,
        caption:     r.caption,
        subjectName: r.subjectName,
        subjectSlug: r.subjectSlug,
        subjectType: 'location' as const,
      }))
    location.value    = rows[0] ?? null
    await layCopy(failed)

    return failed
  }

  return {
    working,
    location,
    savedSections,
    events,
    externalRefs,
    galleryImages,
    people,
    loadLocation,
    resetLocation,
  }
}
