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
import { ref, watch } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { mayEdit } from './useAuth.ts'
import { useWorkingCopy, type WorkingView } from './useWorkingCopy.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { EventListItem } from '@/utils/eventList.ts'
import { layMembers, layRelations } from '@/utils/layRelations.ts'
import { UnitMembersStrategy, UnitAttendeesStrategy } from '@/components/relation/strategies.ts'
import type { RelationEntry, RelationTarget } from '@/components/relation/RelationStrategy.ts'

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

/** The saved fields, by the name the page has for them. */
const FIELDS = {
  name: 'canonicalName', formalName: 'formalName', color: 'color',
  country: 'country', foundedDate: 'foundedDate', dissolvedDate: 'dissolvedDate',
} as const

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published unit. */
export function useUnitData(options: { working?: boolean } = {}) {
  const working     = useWorkingCopy('unit')
  const withWorking = options.working !== false
  /** The editor's list: a course's attendees, else the unit's own members. */
  const personEntries = ref<RelationEntry[]>([])
  const personTargets = ref<RelationTarget[]>([])

  const unit               = ref<UnitNode | null>(null)
  const savedSections      = ref<Section[]>([])
  const legacyDescriptions = ref<LegacyDescription[]>([])
  const parents            = ref<UnitParent[]>([])
  const subUnits           = ref<UnitSubUnit[]>([])
  const courses            = ref<UnitCourse[]>([])
  const members            = ref<UnitMember[]>([])
  const events             = ref<UnitEvent[]>([])
  const externalRefs       = ref<UnitExternalRef[]>([])
  const galleryImages      = ref<SlideImage[]>([])

  /** An editor sees the unit as it was last saved (#583). */
  function lay(view: WorkingView) {
    if (!unit.value) return
    const saved = Object.fromEntries(Object.entries(FIELDS)
      .filter(([, prop]) => prop in view.props)
      .map(([field, prop]) => [field, view.props[prop].to]))
    unit.value = { ...unit.value, ...saved }
    if (view.sections) savedSections.value = view.sections
    const list = unit.value.type === 'course' ? 'attendees' : 'members'
    const published = personEntries.value
    const order = view.order?.[list]
    personEntries.value = layRelations(published, list, view.links ?? [], view.notes ?? [], order)
    if (list === 'members') members.value = layMembers(members.value, published, personEntries.value, order)
  }

  // Who is signed in may be known only after the page has loaded.
  let shown = ''
  watch(mayEdit, async (may) => {
    const slug = shown
    if (!may || !withWorking || !unit.value || !slug || working.state.slug === slug) return
    try {
      const view = await working.load(slug)
      if (shown === slug) lay(view)
    } catch (e) {
      console.error('[useUnitData] working copy', e)
    }
  })

  function resetUnit() {
    working.reset()
    shown = ''
    personEntries.value      = []
    personTargets.value      = []
    unit.value               = null
    savedSections.value      = []
    legacyDescriptions.value = []
    parents.value            = []
    subUnits.value           = []
    courses.value            = []
    members.value            = []
    events.value             = []
    externalRefs.value       = []
    galleryImages.value      = []
  }

  async function loadUnit(slug: string): Promise<string[]> {
    // Create mode — `/district/new` lands here before the node exists.
    if (slug === 'new') {
      unit.value = {
        name: '', formalName: null, type: null, color: null,
        foundedDate: null, dissolvedDate: null, country: null,
      }
      return []
    }
    shown = slug
    // Asked alongside the rest. Without it the editor would save from the published unit, so its failure shuts editing.
    const viewP = withWorking && mayEdit() ? Promise.allSettled([working.load(slug)]) : null

    // The editor's list: which one depends on the unit's type, so it follows the unit query.
    const unitQ = readQuery<UnitNode>('unit.bySlug', { slug })
    const listP = Promise.allSettled([unitQ.then(async rows => {
      if (!rows[0]) return { entries: [], targets: [] }
      const strategy = rows[0].type === 'course' ? UnitAttendeesStrategy : UnitMembersStrategy
      const [entries, targets] = await Promise.all([strategy.fetchEntries(slug), strategy.fetchTargets()])
      return { entries, targets }
    })])

    // The unit query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [
      unitS, sectionS, legacyS,
      parentS, subUnitS, memberS,
      eventS, courseS, refS, galleryS,
    ] = await Promise.allSettled([
      unitQ,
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
    events.value       = part(PART.events, eventS, [])
    courses.value      = part('kurs', courseS, [])
    externalRefs.value = part(PART.links, refS, [])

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

    savedSections.value      = part(PART.description, sectionS, []).map(rowToSection)
    legacyDescriptions.value = part(PART.archive, legacyS, [])
    const [listS] = await listP
    // A list that did not load shuts editing: saved as it is, it would take everyone off.
    const list = part('medlemmer', listS, { entries: [], targets: [] })
    personEntries.value      = list.entries
    personTargets.value      = list.targets
    unit.value               = unitRows[0] ?? null
    // Who is signed in may have become known while the queries ran, before there was a unit for the watch to act on.
    const late = !viewP && withWorking && mayEdit() ? Promise.allSettled([working.load(slug)]) : viewP
    if (late) {
      const [viewS] = await late
      if (viewS.status === 'fulfilled') lay(viewS.value)
      else failed.push('lagrede endringer')
    }

    return failed
  }

  return {
    working,
    personEntries,
    personTargets,
    // Refs
    unit,
    savedSections,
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
