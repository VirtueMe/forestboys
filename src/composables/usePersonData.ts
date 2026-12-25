/**
 * usePersonData — owns the Neo4j data layer for a Person detail page.
 *
 * Returns the reactive refs every section consumes (core identity, hero,
 * gallery, external refs, ranks + options, description sections, all four
 * relation pairs) plus `loadPerson(slug)` and `resetPerson()` for the
 * page's DetailPage callbacks.
 *
 * The composable does NOT watch the route — `DetailPage` already invokes
 * the load/reset hooks on slug change. The page passes them through:
 *
 *   const data = usePersonData()
 *   <DetailPage :load="data.loadPerson" :reset="data.resetPerson" …>
 */
import { ref, computed, watch } from 'vue'
import { useLocationCache } from './useLocationCache.ts'
import { readQuery } from './useNeo4j.ts'
import { mayEdit } from './useAuth.ts'
import { useWorkingCopy, type WorkingView } from './useWorkingCopy.ts'
import { layRelations } from '@/utils/layRelations.ts'
import type { RelationList } from '@/utils/relationChanges.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import type { SlideImage } from '@/components/ImageSlider.vue'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry, RelationTarget } from '@/components/relation/RelationStrategy.ts'
import {
  MembershipStrategy, AttendanceStrategy,
  IncidentStrategy, OperationStrategy,
} from '@/components/relation/strategies.ts'
import { PersonStaysStrategy } from '@/components/relation/stayStrategies.ts'
import type { KnownRank, RankOption, PersonType } from '@/components/person/types.ts'
import { RankHistoryStrategy } from '@/components/relation/rankStrategies.ts'

export interface Neo4jPerson {
  slug: string
  name: string
  secretName: string | null
  home: string | null
  birthYear: number | null
  status: string | null
  serviceClass: string | null
  type: PersonType
}

export interface ExternalRef {
  id:       string
  title:    string | null
  url:      string
  type:     string
  domain:   string | null
  nbBacked: boolean
}

interface SectionRow {
  order:        number | null
  content:      string | null
  citations:    {
    inline:        boolean | null
    sourceId:      string | null
    sourceTitle:   string | null
    sourceUrl:     string | null
    sourceAuthor:  string | null
  }[]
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

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published person. */
export function usePersonData(options: { working?: boolean } = {}) {
  const { init } = useLocationCache()
  const working = useWorkingCopy('person')
  const withWorking = options.working !== false

  const neo4jPerson   = ref<Neo4jPerson | null>(null)
  const heroImage     = ref<{ url: string; caption: string | null } | null>(null)
  const galleryImages = ref<SlideImage[]>([])
  const externalRefs  = ref<ExternalRef[]>([])
  const outlines      = ref<{ slug: string; title: string }[]>([])
  const knownRank     = ref<KnownRank | null>(null)
  const rankHistory   = ref<RelationEntry[]>([])
  const allRanks      = ref<RankOption[]>([])
  const savedSections = ref<Section[]>([])

  const membershipEntries  = ref<RelationEntry[]>([])
  const membershipTargets  = ref<RelationTarget[]>([])
  const attendanceEntries  = ref<RelationEntry[]>([])
  const attendanceTargets  = ref<RelationTarget[]>([])
  const incidentEntries    = ref<RelationEntry[]>([])
  const incidentTargets    = ref<RelationTarget[]>([])
  const operationEntries   = ref<RelationEntry[]>([])
  const operationTargets   = ref<RelationTarget[]>([])
  const stayEntries        = ref<RelationEntry[]>([])
  const stayTargets        = ref<RelationTarget[]>([])

  /** Bundle the four entries/targets pairs so PersonRelations gets one prop. */
  const relationsData = computed(() => ({
    membership: { entries: membershipEntries.value, targets: membershipTargets.value },
    attendance: { entries: attendanceEntries.value, targets: attendanceTargets.value },
    operation:  { entries: operationEntries.value,  targets: operationTargets.value  },
    incident:   { entries: incidentEntries.value,   targets: incidentTargets.value   },
    stay:       { entries: stayEntries.value,       targets: stayTargets.value       },
  }))

  /** An editor sees the person as it was last saved (#539). */
  function lay(view: WorkingView) {
    const p = neo4jPerson.value
    if (!p) return
    const to = <T>(name: string, published: T): T => name in view.props ? view.props[name].to as T : published
    neo4jPerson.value = {
      ...p,
      name:       to('canonicalName', p.name),
      secretName: to('secretName', p.secretName),
      birthYear:  to('birthYear', p.birthYear),
      home:       to('home', p.home),
      type:       to('type', p.type),
    }
    if (view.sections) savedSections.value = view.sections
    if (view.knownRank) knownRank.value = view.knownRank
    const laid = (list: RelationList, entries: typeof rankHistory) =>
      { entries.value = layRelations(entries.value, list, view.links ?? [], view.notes ?? []) }
    laid('memberships', membershipEntries)
    laid('attendances', attendanceEntries)
    laid('operations', operationEntries)
    laid('incidents', incidentEntries)
    laid('stays', stayEntries)
    laid('ranks', rankHistory)
  }

  // Who is signed in may be known only after the page has loaded.
  watch(mayEdit, async (may) => {
    const slug = neo4jPerson.value?.slug
    if (!may || !withWorking || !slug || slug === 'new' || working.state.slug === slug) return
    try {
      const view = await working.load(slug)
      if (neo4jPerson.value?.slug === slug) lay(view)
    } catch (e) {
      console.error('[usePersonData] working copy', e)
    }
  })

  function resetPerson() {
    working.reset()
    neo4jPerson.value   = null
    heroImage.value     = null
    galleryImages.value = []
    externalRefs.value  = []
    outlines.value      = []
    knownRank.value     = null
    rankHistory.value   = []
    allRanks.value      = []
    savedSections.value = []
    membershipEntries.value = []
    membershipTargets.value = []
    attendanceEntries.value = []
    attendanceTargets.value = []
    incidentEntries.value   = []
    incidentTargets.value   = []
    operationEntries.value  = []
    operationTargets.value  = []
    stayEntries.value       = []
    stayTargets.value       = []
  }

  async function loadPerson(slug: string): Promise<string[]> {
    // Create mode — `/person/new` lands here before the node exists.
    // Populate with a blank skeleton so the page renders the edit form
    // instead of the "ikke funnet" state; skip all relation/gallery fetches.
    if (slug === 'new') {
      neo4jPerson.value = {
        slug: 'new', name: '', secretName: null, home: null,
        birthYear: null, status: null, serviceClass: null, type: 'civilian',
      }
      return []
    }

    // IDB cache gives us optional rich extras (description, locations, stations,
    // movie) when a person was in the Sanity dump. Neo4j is the
    // source of existence — a person found in Neo4j but missing from IDB just
    // renders with fewer sections.
    await init()

    // Asked alongside the rest. Without it the editor would save from the published person, so its failure shuts editing.
    const viewP = withWorking && mayEdit() ? Promise.allSettled([working.load(slug)]) : null

    // The person query decides whether the page exists; the rest may fail on their own. A query that did not answer
    // says nothing about whether the person exists, so its failure is thrown on to the page (#514).
    const [
      personS, heroS, galleryS, refS,
      memberS, memberTS, attendS, attendTS,
      incidS, incidTS, operS, operTS,
      rankS, allRankS, sectionS, stayS, stayTS, historyS, outlineS,
    ] = await Promise.allSettled([
      readQuery<Neo4jPerson>('person.bySlug', { slug }),
      // Hero priority: 1) HAS_IMAGE.isHero=true, 2) Source.kind='portrait',
      // 3) first direct image by edge order (Sanity convention).
      readQuery<{ url: string; caption: string | null }>('person.hero', { slug }),
      // Gallery buckets: 0 own, 1 operations, 2 incidents, 3 unit, 4 orgs.
      readQuery<{ url: string; caption: string | null; subjectName: string; subjectSlug: string; subjectType: string; sortKey: number }>('person.gallery', { slug }),
      // External references — Sources this Person is REFERENCED_IN.
      // NB-backed sources sort first, then by type, then by title.
      readQuery<ExternalRef>('person.references', { slug }),
      MembershipStrategy.fetchEntries(slug),
      MembershipStrategy.fetchTargets(),
      AttendanceStrategy.fetchEntries(slug),
      AttendanceStrategy.fetchTargets(),
      IncidentStrategy.fetchEntries(slug),
      IncidentStrategy.fetchTargets(),
      OperationStrategy.fetchEntries(slug),
      OperationStrategy.fetchTargets(),
      readQuery<KnownRank>('person.knownRanks', { slug }),
      readQuery<RankOption>('person.rankOptions'),
      readQuery<SectionRow>('person.sections', { slug }),
      PersonStaysStrategy.fetchEntries(slug),
      PersonStaysStrategy.fetchTargets(),
      RankHistoryStrategy.fetchEntries(slug),
      readQuery<{ slug: string; title: string }>('person.outlines', { slug }),
    ])
    const personRows = core(personS)
    const failed: string[] = []
    const part = partsOf(failed)

    heroImage.value = part('bilde', heroS, [])[0] ?? null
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
    externalRefs.value      = part(PART.links, refS, [])
    outlines.value          = part('annen informasjon', outlineS, [])
    membershipEntries.value = part('medlemskap', memberS, [])
    membershipTargets.value = part('medlemskap', memberTS, [])
    attendanceEntries.value = part('har deltatt på', attendS, [])
    attendanceTargets.value = part('har deltatt på', attendTS, [])
    incidentEntries.value   = part(PART.events, incidS, [])
    incidentTargets.value   = part(PART.events, incidTS, [])
    operationEntries.value  = part('operasjoner', operS, [])
    operationTargets.value  = part('operasjoner', operTS, [])
    stayEntries.value       = part('stasjonert på', stayS, [])
    stayTargets.value       = part('stasjonert på', stayTS, [])
    knownRank.value     = part('grader', rankS, [])[0] ?? null
    rankHistory.value   = part('grader', historyS, [])
    allRanks.value      = part('grader', allRankS, [])
    savedSections.value = part(PART.description, sectionS, []).map(rowToSection)
    neo4jPerson.value   = personRows[0] ?? null
    // Who is signed in may have become known while the queries ran, before there was a person for the watch to act on.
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
    // Refs
    neo4jPerson,
    heroImage,
    galleryImages,
    externalRefs,
    outlines,
    knownRank,
    rankHistory,
    allRanks,
    savedSections,
    membershipEntries, membershipTargets,
    attendanceEntries, attendanceTargets,
    incidentEntries,   incidentTargets,
    operationEntries,  operationTargets,
    stayEntries,       stayTargets,
    // Derived
    relationsData,
    // Lifecycle
    loadPerson,
    resetPerson,
  }
}
