/**
 * useTransportData — Neo4j data layer for a Transport (vehicle/aircraft)
 * detail page. Mirror of useStationData / useUnitData.
 *
 * Legacy properties carried in from the Sanity import — `description`
 * (free text), `links` (JSON string), `rawUnit`, `regser`, `reserve` —
 * stay on the node and are surfaced by the ViewPane until structured
 * editors take them over. New editor writes target HAS_CONTENT only.
 *
 * Relations:
 *  - (:Person)-[:CREW_OF {role, startDate, endDate}]->(t)  — Mannskap, role from the `crew` roles
 *  - (e:Operation|Incident)-[:USED]->(t) — Hendelser, each with its crew (CrewAssignment, utils/transportEventCrew.ts)
 *  - (t)-[:HAS_IMAGE]->(:Source)       — Galleri
 *  - (t)-[:REFERENCED_IN]->(:Source)   — Lenker
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { core, partsOf } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import { tidyText } from '@/utils/tidyText'
import type { EventListItem } from '@/utils/eventList.ts'
import { isTransportKind, type TransportKind } from '@/utils/transportKind.ts'
import { crewByEvent, type TransportEventCrewRow } from '@/utils/transportEventCrew.ts'
import { TransportCrewStrategy } from '@/components/relation/crewStrategies.ts'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'

export interface TransportNode {
  name:        string
  type:        string | null
  /** Aircraft or vessel (#458); null until an editor sets it. Crew roles are checked against it. */
  kind:        TransportKind | null
  unit:        string | null
  regser:      string | null
  reserve:     string | null
  /** Legacy free-text description from Sanity migration. */
  description: string | null
  /** Legacy JSON-string of [{title, link}] from Sanity migration. */
  links:       string | null
}

/** An event the transport was used in, with the crew assigned to it there. */
export interface TransportEvent extends EventListItem { crew: RelationEntry[] }
export interface TransportExternalRef {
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

export function useTransportData() {
  const transport     = ref<TransportNode | null>(null)
  const savedSections = ref<Section[]>([])
  /** What the last load could not fetch while the transport itself loaded; the page names it. */
  const failedParts   = ref<string[]>([])
  const crew          = ref<RelationEntry[]>([])
  const events        = ref<TransportEvent[]>([])
  const externalRefs  = ref<TransportExternalRef[]>([])
  const galleryImages = ref<SlideImage[]>([])

  function resetTransport() {
    transport.value     = null
    savedSections.value = []
    failedParts.value   = []
    crew.value          = []
    events.value        = []
    externalRefs.value  = []
    galleryImages.value = []
  }

  async function loadTransport(slug: string) {
    if (slug === 'new') {
      transport.value = {
        name: '', type: null, kind: null, unit: null, regser: null, reserve: null,
        description: null, links: null,
      }
      return
    }
    // The transport query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [transportS, sectionS, crewS, eventS, eventCrewS, refS, galleryS] = await Promise.allSettled([
      readQuery<TransportNode>('transport.bySlug', { slug }),
      readQuery<SectionRow>('transport.sections', { slug }),
      // Crew — one entry per stint, shared with the editor.
      TransportCrewStrategy.fetchEntries(slug),
      readQuery<EventListItem>('transport.events', { slug }),
      readQuery<TransportEventCrewRow>('transport.eventCrew', { slug }),
      readQuery<TransportExternalRef>('transport.references', { slug }),
      readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string }>('transport.gallery', { slug }),
    ])
    const transportRows = core(transportS)
    const failed: string[] = []
    const part = partsOf(failed)

    crew.value         = part('mannskap', crewS, [])
    const crews        = crewByEvent(part('mannskap', eventCrewS, []))
    events.value       = part('hendelser', eventS, []).map(e => ({
      ...e,
      crew: (crews.get(e.slug) ?? []).map(r => ({
        edgeId: null, targetSlug: r.personSlug, targetName: r.personName, role: r.role,
        startDate: null, endDate: null, sections: [], hasDescription: false,
      })),
    }))
    externalRefs.value = part('lenker', refS, [])

    const seen = new Set<string>()
    galleryImages.value = part('galleri', galleryS, [])
      .filter(r => !seen.has(r.url) && seen.add(r.url))
      .map(r => ({
        url:         r.url,
        caption:     r.caption,
        subjectName: r.subjectName,
        subjectSlug: r.subjectSlug,
        subjectType: 'transport' as SlideImage['subjectType'],
      }))

    savedSections.value = part('beskrivelse', sectionS, []).map(rowToSection)
    failedParts.value   = failed
    const row = transportRows[0]
    transport.value = row
      ? { ...row,
          name:   tidyText(row.name) ?? '',
          type:   tidyText(row.type),
          kind:   isTransportKind(row.kind) ? row.kind : null,
          unit:   tidyText(row.unit),
          regser: tidyText(row.regser) }
      : null
  }

  return {
    transport,
    savedSections,
    failedParts,
    crew,
    events,
    externalRefs,
    galleryImages,
    loadTransport,
    resetTransport,
  }
}
