/**
 * useOrganizationData — owns the Neo4j data layer for an Organization
 * detail page. Mirrors the shape of usePersonData.
 *
 * Returns the reactive refs every section consumes (org core fields,
 * description sections, sub-unit relations + targets, orchestrated
 * operations + incidents, participants reached via incidents, gallery,
 * external refs) plus `loadOrg(slug)` and `resetOrg()` for the page's
 * DetailPage callbacks.
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { usePageWorking } from './usePageWorking.ts'
import { layRelations } from '@/utils/layRelations.ts'
import type { WorkingView } from './useWorkingCopy.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry, RelationTarget } from '@/components/relation/RelationStrategy.ts'
import { OrganizationUnitsStrategy, OrgOperationsStrategy, OrgIncidentsStrategy } from '@/components/relation/strategies.ts'
import type { ExternalRef } from '@/components/person/PersonExternalRefs.vue'

export interface OrgNode {
  name:          string
  formalName:    string | null
  abbreviation:  string | null
  sortingName:   string | null
  color:         string | null
  foundedDate:   string | null
  dissolvedDate: string | null
  country:       string | null
}

export interface DeltakerLink { slug: string; name: string; eventCount: number }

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

/** The saved fields, by the name the page has for them. */
const FIELDS = {
  name: 'canonicalName', formalName: 'formalName', abbreviation: 'abbreviation', sortingName: 'sortingName', color: 'color',
  foundedDate: 'foundedDate', dissolvedDate: 'dissolvedDate', country: 'country',
} as const

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published page. */
export function useOrganizationData(options: { working?: boolean } = {}) {
  const org           = ref<OrgNode | null>(null)
  const savedSections = ref<Section[]>([])
  const unitEntries   = ref<RelationEntry[]>([])
  const unitTargets   = ref<RelationTarget[]>([])
  const operationEntries = ref<RelationEntry[]>([])
  const operationTargets = ref<RelationTarget[]>([])
  const incidentEntries  = ref<RelationEntry[]>([])
  const incidentTargets  = ref<RelationTarget[]>([])
  const people        = ref<DeltakerLink[]>([])
  const externalRefs  = ref<ExternalRef[]>([])
  const galleryImages = ref<SlideImage[]>([])

  /** An editor sees the page as it was last saved (#627). */
  function lay(view: WorkingView) {
    if (!org.value) return
    const saved = Object.fromEntries(Object.entries(FIELDS)
      .filter(([, prop]) => prop in view.props)
      .map(([field, prop]) => [field, view.props[prop].to ?? (field === 'name' ? '' : null)]))
    org.value = { ...org.value, ...saved }
    if (view.sections) savedSections.value = view.sections
    const links = view.links ?? []
    unitEntries.value      = layRelations(unitEntries.value, 'units', links, view.notes ?? [], view.order?.units)
    operationEntries.value = layRelations(operationEntries.value, 'operations', links, [])
    incidentEntries.value  = layRelations(incidentEntries.value, 'incidents', links, [])
  }
  const { working, begin, reset } = usePageWorking('organization', lay, () => !!org.value, options.working !== false)

  function resetOrg() {
    reset()
    org.value              = null
    savedSections.value    = []
    unitEntries.value      = []
    unitTargets.value      = []
    operationEntries.value = []
    operationTargets.value = []
    incidentEntries.value  = []
    incidentTargets.value  = []
    people.value           = []
    externalRefs.value     = []
    galleryImages.value    = []
  }

  async function loadOrg(slug: string): Promise<string[]> {
    // Create mode — `/organization/new` lands here before the node exists.
    // Populate `org` with a blank skeleton so the page renders the edit form
    // instead of the "ikke funnet" state; skip all relation/gallery fetches.
    if (slug === 'new') {
      org.value = {
        name: '', formalName: null, abbreviation: null, sortingName: null,
        color: null, foundedDate: null, dissolvedDate: null, country: null,
      }
      return []
    }
    const layCopy = begin(slug)
    // The organization query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [
      orgS, sectionS,
      unitES, unitTS,
      opES, opTS, incES, incTS,
      peopleS, refS, galleryS,
    ] = await Promise.allSettled([
      readQuery<OrgNode>('organization.bySlug', { slug }),
      // Descriptions — HAS_CONTENT sections, same shape as Person sections.
      readQuery<SectionRow>('organization.sections', { slug }),
      // Sub-units — PART_OF edges carry role/order, plus a
      // HAS_MEMBER_UNIT_NOTE Description (rendered via the relation popup
      // as the unit's annotation on this org's roster).
      OrganizationUnitsStrategy.fetchEntries(slug),
      OrganizationUnitsStrategy.fetchTargets(),
      // Operasjoner / Hendelser ORCHESTRATED_BY this org — editor manages
      // the edge set; "+ Opprett ny" inside the picker jumps to
      // AdminEventNewView with ?forOrg= for new event creation.
      OrgOperationsStrategy.fetchEntries(slug),
      OrgOperationsStrategy.fetchTargets(),
      OrgIncidentsStrategy.fetchEntries(slug),
      OrgIncidentsStrategy.fetchTargets(),
      // Participants reached via Incidents (empty until round 3).
      readQuery<DeltakerLink>('organization.participants', { slug }),
      // External references — Sources this Organization is REFERENCED_IN.
      readQuery<ExternalRef>('organization.references', { slug }),
      // Gallery — buckets: 0 own, 1 operations, 2 units, 3 incidents, 4 people.
      // HAS_IMAGE.scope = 'entity' pins a Source to its attachment and is
      // filtered out of every propagating hop.
      readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string; subjectType: string; sortKey: number }>('organization.gallery', { slug }),
    ])
    const orgRows = core(orgS)
    const failed: string[] = []
    const part = partsOf(failed)

    unitEntries.value      = part('underavdelinger', unitES, [])
    unitTargets.value      = part('underavdelinger', unitTS, [])
    operationEntries.value = part('operasjoner', opES, [])
    operationTargets.value = part('operasjoner', opTS, [])
    incidentEntries.value  = part(PART.events, incES, [])
    incidentTargets.value  = part(PART.events, incTS, [])
    people.value           = part('deltakere', peopleS, [])
    externalRefs.value     = part(PART.links, refS, [])

    // Dedupe by URL (same Source can surface via multiple traversals).
    const seen = new Set<string>()
    galleryImages.value = part(PART.gallery, galleryS, [])
      .filter(r => !seen.has(r.url) && seen.add(r.url))
      .map(r => ({
        url:         r.url,
        caption:     r.caption,
        subjectName: r.subjectName,
        subjectSlug: r.subjectSlug,
        subjectType: r.subjectType as SlideImage['subjectType'],
      }))

    savedSections.value = part(PART.description, sectionS, []).map(rowToSection)
    org.value           = orgRows[0] ?? null

    await layCopy(failed)

    return failed
  }

  return {
    working,
    // Refs
    org,
    savedSections,
    unitEntries,      unitTargets,
    operationEntries, operationTargets,
    incidentEntries,  incidentTargets,
    people,
    externalRefs,
    galleryImages,
    // Lifecycle
    loadOrg,
    resetOrg,
  }
}
