/**
 * useEventData — Neo4j data layer shared by Operation + Incident.
 *
 * Both kinds are read through EventDetail.vue, which injects this (or the
 * proposal-wrapped version) so a bundle touching Operation/Incident can
 * render a focused preview.
 *
 * Returned refs cover the whole page: kind, name, date, description
 * sections, places, bases, gallery, links and the relation arrays.
 */
import { ref, computed } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { PART, softPartsOf } from '@/utils/settled.ts'
import { toEventLinks, type EventLink } from './useEventsList.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry, RelationStrategy, RelationTarget } from '@/components/relation/RelationStrategy.ts'
import {
  PersonInvolvementStrategy, PersonParticipationStrategy,
  SubIncidentsStrategy, SubOperationsStrategy, OperationIncidentsStrategy,
  IncidentInOperationStrategy,
  OperationOrganizationsStrategy, OperationUnitsStrategy,
  OperationFromLocationStrategy, OperationToLocationStrategy,
  OperationFromStationStrategy,  OperationToStationStrategy,
  IncidentAtLocationStrategy, IncidentAtStationStrategy,
} from '@/components/relation/strategies.ts'
import { EventTransportCrewStrategy, crewEntry } from '@/components/relation/eventCrew.ts'
import { usePageWorking } from './usePageWorking.ts'
import type { WorkingView } from './useWorkingCopy.ts'
import { layRelations } from '@/utils/layRelations.ts'
import { rowToSection, type SectionRow } from './useLocationData.ts'
import type { EventList } from '@/utils/relationChanges.ts'

export type EventKind = 'incident' | 'operation'

export interface EventNode {
  slug:          string
  kind:          EventKind
  canonicalName: string
  date:          string | null
}

export interface EventLocationRef {
  slug:  string
  title: string
  lat:   number | null
  lng:   number | null
}

export interface EventStationRef {
  slug:  string
  title: string
}

export interface EventGalleryImage {
  id:      string
  url:     string | null
  caption: string | null
}

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published event. */
export function useEventData(options: { working?: boolean } = {}) {
  const event         = ref<EventNode | null>(null)
  const savedSections = ref<Section[]>([])

  const locationFrom = ref<EventLocationRef | null>(null)
  const locationTo   = ref<EventLocationRef | null>(null)
  const stationFrom  = ref<EventStationRef  | null>(null)
  const stationTo    = ref<EventStationRef  | null>(null)
  const gallery      = ref<EventGalleryImage[]>([])
  const links        = ref<EventLink[]>([])

  const personEntries        = ref<RelationEntry[]>([])
  const personTargets        = ref<RelationTarget[]>([])
  const subIncidentEntries   = ref<RelationEntry[]>([])
  const subIncidentTargets   = ref<RelationTarget[]>([])
  const subOperationEntries  = ref<RelationEntry[]>([])
  const subOperationTargets  = ref<RelationTarget[]>([])
  const opIncidentEntries    = ref<RelationEntry[]>([])
  const opIncidentTargets    = ref<RelationTarget[]>([])
  const inOperationEntries   = ref<RelationEntry[]>([])
  const inOperationTargets   = ref<RelationTarget[]>([])
  const orgEntries           = ref<RelationEntry[]>([])
  const orgTargets           = ref<RelationTarget[]>([])
  const unitEntries          = ref<RelationEntry[]>([])
  const unitTargets          = ref<RelationTarget[]>([])
  const transportEntries     = ref<RelationEntry[]>([])
  const transportTargets     = ref<RelationTarget[]>([])
  // Location/station single-target slots. Loaded lazy-by-kind: an
  // Incident gets `at*`; an Operation gets `from*` + `to*`. The unused
  // sets stay empty.
  const fromLocationEntries  = ref<RelationEntry[]>([])
  const fromLocationTargets  = ref<RelationTarget[]>([])
  const toLocationEntries    = ref<RelationEntry[]>([])
  const toLocationTargets    = ref<RelationTarget[]>([])
  const fromStationEntries   = ref<RelationEntry[]>([])
  const fromStationTargets   = ref<RelationTarget[]>([])
  const toStationEntries     = ref<RelationEntry[]>([])
  const toStationTargets     = ref<RelationTarget[]>([])
  const atLocationEntries    = ref<RelationEntry[]>([])
  const atLocationTargets    = ref<RelationTarget[]>([])
  const atStationEntries     = ref<RelationEntry[]>([])
  const atStationTargets     = ref<RelationTarget[]>([])

  /** Edges that block a kind flip from Operation → Incident. Surfaced as
   *  an (i) marker so admins know what they need to detach (or force) before
   *  a demote. Empty when current kind is 'incident' (promotion has no
   *  blockers under the RELATED_TO model). */
  const demoteBlockers = computed<{ orgs: { slug: string; name: string }[]; units: { slug: string; name: string }[] }>(() => {
    if (event.value?.kind !== 'operation') return { orgs: [], units: [] }
    return {
      orgs:  orgEntries.value.map(e  => ({ slug: e.targetSlug, name: e.targetName })),
      units: unitEntries.value.map(e => ({ slug: e.targetSlug, name: e.targetName })),
    }
  })

  const LISTS: Record<EventList, typeof personEntries> = {
    people: personEntries, units: unitEntries, organizations: orgEntries, transport: transportEntries,
    subOperations: subOperationEntries, opIncidents: opIncidentEntries,
    fromLocation: fromLocationEntries, toLocation: toLocationEntries,
    fromStation: fromStationEntries, toStation: toStationEntries,
    subIncidents: subIncidentEntries, inOperation: inOperationEntries,
    atLocation: atLocationEntries, atStation: atStationEntries,
  }

  /** An editor sees an event as it was last saved (#584, #610). */
  function lay(view: WorkingView) {
    if (!event.value) return
    const { date } = view.props
    const name = view.props.codeName ?? view.props.title
    if (name) event.value.canonicalName = String(name.to)
    if (date) event.value.date = typeof date.to === 'string' ? date.to : null
    if (view.sections) savedSections.value = view.sections

    const links = view.links ?? []
    for (const [list, entries] of Object.entries(LISTS) as [EventList, typeof personEntries][]) {
      entries.value = layRelations(entries.value, list, links, view.notes ?? [], view.order?.[list])
    }
    const removed = new Set(links.filter(l => l.list === 'people' && l.action === 'remove').map(l => l.targetSlug))
    transportEntries.value = transportEntries.value.map(t => {
      const crew = view.crew?.[t.targetSlug]
      const rows = crew ? crew.map(c => crewEntry(c.personSlug, c.personName, c.role, c.id)) : t.crew ?? []
      return { ...t, crew: rows.filter(c => !removed.has(c.targetSlug)) }
    })
  }
  const { working, begin, reset } = usePageWorking('event', lay, () => !!event.value, options.working !== false)

  function resetEvent() {
    reset()
    event.value                = null
    savedSections.value        = []
    locationFrom.value         = null
    locationTo.value           = null
    stationFrom.value          = null
    stationTo.value            = null
    gallery.value              = []
    links.value                = []
    personEntries.value        = []
    personTargets.value        = []
    subIncidentEntries.value   = []
    subIncidentTargets.value   = []
    subOperationEntries.value  = []
    subOperationTargets.value  = []
    opIncidentEntries.value    = []
    opIncidentTargets.value    = []
    inOperationEntries.value   = []
    inOperationTargets.value   = []
    orgEntries.value           = []
    orgTargets.value           = []
    unitEntries.value          = []
    unitTargets.value          = []
    transportEntries.value     = []
    transportTargets.value     = []
    fromLocationEntries.value  = []
    fromLocationTargets.value  = []
    toLocationEntries.value    = []
    toLocationTargets.value    = []
    fromStationEntries.value   = []
    fromStationTargets.value   = []
    toStationEntries.value     = []
    toStationTargets.value     = []
    atLocationEntries.value    = []
    atLocationTargets.value    = []
    atStationEntries.value     = []
    atStationTargets.value     = []
  }

  // A load that is overtaken (the reader went on to another event) writes nothing.
  let current = 0

  /**
   * Throws when the event itself could not be read (#530). Otherwise returns the names of the parts that failed: they come
   * back empty, so nothing may be saved from them. `event` is set last, so no editor opens on lists still loading.
   */
  async function loadEvent(slug: string): Promise<string[]> {
    const mine = ++current
    if (slug === 'new') {
      event.value = { slug: '', kind: 'incident', canonicalName: '', date: null }
      return []
    }
    if (working.state.slug && working.state.slug !== slug) reset()
    const rows = await readQuery<{ kind: EventKind; name: string | null; date: string | null }>('event.bySlug', { slug })
    if (mine !== current) return []
    const row = rows[0]
    if (!row) {
      event.value = null
      return []
    }

    const layCopy = begin(slug)

    const failed: string[] = []
    const soft = softPartsOf(failed)
    const persons = row.kind === 'operation' ? PersonParticipationStrategy : PersonInvolvementStrategy
    // The label is part of the query's name (event.operationSections, event.incidentSections, …).
    const q = (what: string) => `event.${row.kind}${what}`
    const read = <T>(label: string, what: string) => soft(label, readQuery<T>(q(what), { slug }), [])
    const list = (label: string, strategy: RelationStrategy) => [
      soft(label, strategy.fetchEntries(slug), []),
      soft(label, strategy.fetchTargets(), []),
    ] as const

    const [descRows, locFromRows, locToRows, stFromRows, stToRows, galleryRows, linkRows] = await Promise.all([
      read<SectionRow>(PART.description, 'Sections'),
      read<EventLocationRef>(PART.place, 'FromLocation'),
      read<EventLocationRef>(PART.place, 'ToLocation'),
      read<EventStationRef>(PART.base, 'FromStation'),
      read<EventStationRef>(PART.base, 'ToStation'),
      read<EventGalleryImage>(PART.gallery, 'Gallery'),
      read<{ id: string | null; title: string | null; url: string | null }>(PART.links, 'Links'),
    ])
    const [pe, pt, te, tt] = await Promise.all([
      ...list(PART.people, persons),
      ...list('transportmidler', EventTransportCrewStrategy),
    ])
    const incident = row.kind === 'incident' ? await Promise.all([
      ...list(PART.events, SubIncidentsStrategy),
      ...list(PART.events, IncidentInOperationStrategy),
      ...list(PART.place, IncidentAtLocationStrategy),
      ...list(PART.base, IncidentAtStationStrategy),
    ]) : null
    const operation = row.kind === 'operation' ? await Promise.all([
      ...list(PART.events, SubOperationsStrategy),
      ...list(PART.events, OperationIncidentsStrategy),
      ...list('organisasjoner', OperationOrganizationsStrategy),
      ...list('avdelinger', OperationUnitsStrategy),
      ...list(PART.place, OperationFromLocationStrategy),
      ...list(PART.place, OperationToLocationStrategy),
      ...list(PART.base, OperationFromStationStrategy),
      ...list(PART.base, OperationToStationStrategy),
    ]) : null
    if (mine !== current) return []

    savedSections.value = descRows.map(rowToSection)
    locationFrom.value  = locFromRows[0] ?? null
    locationTo.value    = locToRows[0]   ?? null
    stationFrom.value   = stFromRows[0]  ?? null
    stationTo.value     = stToRows[0]    ?? null
    gallery.value       = galleryRows
    links.value         = toEventLinks(linkRows)
    ;[personEntries.value, personTargets.value, transportEntries.value, transportTargets.value] = [pe, pt, te, tt]
    if (incident) {
      ;[
        subIncidentEntries.value, subIncidentTargets.value,
        inOperationEntries.value, inOperationTargets.value,
        atLocationEntries.value,  atLocationTargets.value,
        atStationEntries.value,   atStationTargets.value,
      ] = incident
    }
    if (operation) {
      ;[
        subOperationEntries.value, subOperationTargets.value,
        opIncidentEntries.value,   opIncidentTargets.value,
        orgEntries.value,          orgTargets.value,
        unitEntries.value,         unitTargets.value,
        fromLocationEntries.value, fromLocationTargets.value,
        toLocationEntries.value,   toLocationTargets.value,
        fromStationEntries.value,  fromStationTargets.value,
        toStationEntries.value,    toStationTargets.value,
      ] = operation
    }
    event.value = { slug, kind: row.kind, canonicalName: row.name ?? slug, date: row.date }
    await layCopy?.(failed)
    return failed
  }

  return {
    working,
    event,
    savedSections,
    locationFrom, locationTo,
    stationFrom,  stationTo,
    gallery,
    links,
    personEntries, personTargets,
    subIncidentEntries, subIncidentTargets,
    subOperationEntries, subOperationTargets,
    opIncidentEntries,  opIncidentTargets,
    inOperationEntries, inOperationTargets,
    orgEntries,         orgTargets,
    unitEntries,        unitTargets,
    transportEntries,   transportTargets,
    fromLocationEntries, fromLocationTargets,
    toLocationEntries,   toLocationTargets,
    fromStationEntries,  fromStationTargets,
    toStationEntries,    toStationTargets,
    atLocationEntries,   atLocationTargets,
    atStationEntries,    atStationTargets,
    demoteBlockers,
    loadEvent,
    resetEvent,
  }
}
