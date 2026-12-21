/**
 * useUnitData — owns the Neo4j data layer for a Unit (district) detail
 * page. Mirrors useOrganizationData / usePersonData.
 *
 * Returns the reactive refs every section consumes (unit core fields,
 * editable HAS_CONTENT sections, legacy ABOUT descriptions, parents,
 * sub-units, training courses, members, incidents, gallery, external
 * refs) plus `loadUnit(slug)` and `resetUnit()` for the page's
 * DetailPage callbacks.
 *
 * Two description models coexist on Unit:
 *  - `savedSections` (HAS_CONTENT) — the new editor model, mirror of
 *    Org/Person; managed by SectionsEditor.
 *  - `legacyDescriptions` (ABOUT) — the sanity-outline-migration stack
 *    (multi-author/recordedDate). Rendered read-only by the ViewPane
 *    until a future migration converts them to HAS_CONTENT.
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { core, partsOf } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { EventListItem } from '@/utils/eventList.ts'

export interface UnitNode {
  name:          string
  formalName:    string | null
  type:          string | null
  color:         string | null
  foundedDate:   string | null
  dissolvedDate: string | null
  country:       string | null
}

export interface LegacyDescription {
  content:      string | null
  recordedDate: string | null
  author:       string | null
  sourceRefs:   string[] | null
}

export interface UnitParent {
  name:        string
  slug:        string
  label:       'Organization' | 'Unit'
  color:       string | null
  role:        string | null
  description: string | null
  sourceRefs:  string[] | null
  order:       number
}

export interface UnitMember {
  slug:        string
  name:        string
  rank:        string | null
  status:      string | null
  role:        string | null
  description: string | null
  sourceRefs:  string[] | null
  startDate:   string | null
  endDate:     string | null
}

export interface UnitCourse {
  slug:         string
  letter:       string
  startDate:    string | null
  studentCount: number
  missingCount: number
  targetGroup:  string | null
}

export type UnitEvent = EventListItem
export interface UnitSubUnit { name: string; slug: string }
export interface UnitExternalRef {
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

export function useUnitData() {
  const unit               = ref<UnitNode | null>(null)
  const savedSections      = ref<Section[]>([])
  /** What the last load could not fetch while the unit itself loaded; the page names it. */
  const failedParts         = ref<string[]>([])
  const legacyDescriptions = ref<LegacyDescription[]>([])
  const parents            = ref<UnitParent[]>([])
  const subUnits           = ref<UnitSubUnit[]>([])
  const courses            = ref<UnitCourse[]>([])
  const members            = ref<UnitMember[]>([])
  const events             = ref<UnitEvent[]>([])
  const externalRefs       = ref<UnitExternalRef[]>([])
  const galleryImages      = ref<SlideImage[]>([])

  function resetUnit() {
    unit.value               = null
    savedSections.value      = []
    failedParts.value        = []
    legacyDescriptions.value = []
    parents.value            = []
    subUnits.value           = []
    courses.value            = []
    members.value            = []
    events.value             = []
    externalRefs.value       = []
    galleryImages.value      = []
  }

  async function loadUnit(slug: string) {
    // Create mode — `/district/new` lands here before the node exists.
    if (slug === 'new') {
      unit.value = {
        name: '', formalName: null, type: null, color: null,
        foundedDate: null, dissolvedDate: null, country: null,
      }
      return
    }
    // The unit query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [
      unitS, sectionS, legacyS,
      parentS, subUnitS, memberS,
      eventS, courseS, refS, galleryS,
    ] = await Promise.allSettled([
      readQuery<UnitNode>('unit.bySlug', { slug }),
      // HAS_CONTENT sections — editor model, mirror of Org/Person.
      readQuery<SectionRow>('unit.sections', { slug }),
      // Legacy ABOUT descriptions — read-only stack from
      // sanity-outline-migration. Future task: migrate to HAS_CONTENT.
      readQuery<{ content: string | null; recordedDate: string | null; author: string | null; sourceRefs: string[] }>('unit.legacyDescriptions', { slug }),
      // Parents — PART_OF edges with role/description/order.
      readQuery<UnitParent>('unit.parents', { slug }),
      // Sub-units — exclude training courses (own table below).
      readQuery<UnitSubUnit>('unit.subUnits', { slug }),
      // Members — with rank (skip Menig baseline) + status + edge meta.
      readQuery<UnitMember>('unit.members', { slug }),
      // The members' incidents and operations within the unit's lifetime: an operation counts when its period
      // overlaps it. An incident has a date, an operation startDate / endDate (#284).
      readQuery<UnitEvent>('unit.events', { slug }),
      // Training courses — Unit{type:"course"} children.
      readQuery<UnitCourse>('unit.courses', { slug }),
      // External refs — Sources REFERENCED_IN.
      readQuery<UnitExternalRef>('unit.references', { slug }),
      // Gallery — buckets: 0 own, 1 operations, 2 parent org, 3 incidents, 4 people.
      readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string; subjectType: string; sortKey: number }>('unit.gallery', { slug }),
    ])
    const unitRows = core(unitS)
    const failed: string[] = []
    const part = partsOf(failed)

    parents.value      = part('overordnede avdelinger', parentS, [])
    subUnits.value     = part('underavdelinger', subUnitS, [])
    members.value      = part('medlemmer', memberS, [])
    events.value       = part('hendelser', eventS, [])
    courses.value      = part('kurs', courseS, [])
    externalRefs.value = part('lenker', refS, [])

    const seen = new Set<string>()
    galleryImages.value = part('galleri', galleryS, [])
      .filter(r => !seen.has(r.url) && seen.add(r.url))
      .map(r => ({
        url:         r.url,
        caption:     r.caption,
        subjectName: r.subjectName,
        subjectSlug: r.subjectSlug,
        subjectType: r.subjectType as SlideImage['subjectType'],
      }))

    savedSections.value      = part('beskrivelse', sectionS, []).map(rowToSection)
    legacyDescriptions.value = part('beskrivelse (arkiv)', legacyS, [])
    failedParts.value        = failed
    unit.value               = unitRows[0] ?? null
  }

  return {
    // Refs
    unit,
    savedSections,
    failedParts,
    legacyDescriptions,
    parents,
    subUnits,
    courses,
    members,
    events,
    externalRefs,
    galleryImages,
    // Lifecycle
    loadUnit,
    resetUnit,
  }
}
