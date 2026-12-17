/**
 * useStationData — Neo4j data layer for a Station detail page. Mirror
 * of useUnitData / useOrganizationData / usePersonData.
 *
 * Station core fields come from Neo4j (no more Sanity → IndexedDB read
 * path). Existing legacy properties on the node — `description` (free
 * text), `links` (JSON string), `activeFrom`, `activeTo` — stay visible
 * in the ViewPane until they're migrated to the structured model
 * (HAS_CONTENT / REFERENCED_IN). New editor writes target the
 * HAS_CONTENT description model only.
 *
 * Relations:
 *  - (:Person)-[:STATIONED_AT]->(s)  — Deltakere
 *  - (e:Operation|Incident)-[:FROM_STATION|TO_STATION]->(s) — Hendelser
 *  - (s)-[:HAS_IMAGE]->(:Source)     — Galleri
 *  - (s)-[:REFERENCED_IN]->(:Source) — Lenker
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
import { StationStaysStrategy } from '@/components/relation/stayStrategies.ts'
import type { NameType } from '@/utils/stationNames.ts'
import type { StationCategory } from '@/utils/stationCategory.ts'
import type { EventListItem } from '@/utils/eventList.ts'

export interface StationNode {
  name:        string
  /** Free-text function from Sanity ("SOE Training School", "MTB base") — shown as Funksjon. */
  type:        string | null
  /** The controlled value — Skole / Base / Flyplass / Annet; null until someone sets it. */
  category:    StationCategory | null
  /** What backs the station's facts — a document, a page (`<source-id>#page:A163`). */
  sourceRefs:  string[]
  lat:         number | null
  lng:         number | null
  activeFrom:  string | null
  activeTo:    string | null
  /** Legacy free-text description from Sanity migration. Read-only. */
  description: string | null
  /** Legacy JSON-string of [{title, link}] from Sanity migration. */
  links:       string | null
}

export type StationNameType = NameType

/** One other name of the Station — (:Station)-[:HAS_NAME]->(:Name), docs/SCHEMA.md. */
export interface StationName {
  id:         string
  value:      string
  type:       StationNameType
  from:       string | null
  fromAbout:  boolean
  to:         string | null
  toAbout:    boolean
  sourceRefs: string[]
}

export interface StationEvent extends EventListItem { direction: 'departed' | 'arrived' }
export interface StationExternalRef {
  id: string; title: string | null; url: string;
  type: string; domain: string | null; nbBacked: boolean
}

interface SectionRow {
  order:        number | null
  content:      string | null
  citations: Array<{
    inline:        boolean | null
    sourceId:      string | null
    sourceTitle:   string | null
    sourceUrl:     string | null
    sourceAuthor:  string | null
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

function rowToSection(r: SectionRow): Section {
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

export function useStationData() {
  const station       = ref<StationNode | null>(null)
  const savedSections = ref<Section[]>([])
  const names         = ref<StationName[]>([])
  const people        = ref<RelationEntry[]>([])
  const events        = ref<StationEvent[]>([])
  const externalRefs  = ref<StationExternalRef[]>([])
  const galleryImages = ref<SlideImage[]>([])

  function resetStation() {
    station.value       = null
    savedSections.value = []
    names.value         = []
    people.value        = []
    events.value        = []
    externalRefs.value  = []
    galleryImages.value = []
  }

  async function loadStation(slug: string) {
    if (slug === 'new') {
      station.value = {
        name: '', type: null, category: null, sourceRefs: [], lat: null, lng: null,
        activeFrom: null, activeTo: null,
        description: null, links: null,
      }
      return
    }
    try {
      const [stationRows, sectionRows, nameRows, peopleRows, eventRows, refRows, galleryRows] = await Promise.all([
        readQuery<StationNode>('station.bySlug', { slug }),
        readQuery<SectionRow>('station.sections', { slug }),
        readQuery<{
          id: string; order: number | null; value: string; type: StationNameType
          from: string | null; fromAbout: boolean | null; to: string | null; toAbout: boolean | null
          sourceRefs: string[] | null
        }>('station.names', { slug }),
        StationStaysStrategy.fetchEntries(slug),
        readQuery<StationEvent>('station.events', { slug }),
        readQuery<StationExternalRef>('station.references', { slug }),
        readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string }>('station.gallery', { slug }),
      ])

      station.value      = stationRows[0] ?? null
      names.value        = nameRows.map(n => ({
        id:         n.id,
        value:      n.value,
        type:       n.type,
        from:       n.from,
        fromAbout:  n.fromAbout ?? false,
        to:         n.to,
        toAbout:    n.toAbout ?? false,
        sourceRefs: n.sourceRefs ?? [],
      }))
      people.value       = peopleRows
      events.value       = eventRows
      externalRefs.value = refRows

      const seen = new Set<string>()
      galleryImages.value = galleryRows
        .filter(r => !seen.has(r.url) && seen.add(r.url))
        .map(r => ({
          url:         r.url,
          caption:     r.caption,
          subjectName: r.subjectName,
          subjectSlug: r.subjectSlug,
          subjectType: 'station' as SlideImage['subjectType'],
        }))

      savedSections.value = sectionRows.map(rowToSection)
    } catch (err) {
      console.error('[useStationData] load failed:', err)
      station.value = null
    }
  }

  return {
    station,
    savedSections,
    names,
    people,
    events,
    externalRefs,
    galleryImages,
    loadStation,
    resetStation,
  }
}
