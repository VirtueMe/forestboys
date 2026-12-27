/**
 * Concrete strategies for Person → Unit relations: membership + course
 * attendance. Data-fetching / saving only — labels and display config live
 * in the component props at call site.
 */

import { readQuery } from '@/composables/useNeo4j.ts'
import { authFetch }  from '@/composables/useAuth.ts'
import type { Send } from '@/composables/useWorkingCopy.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry, RelationStrategy, RelationTarget } from './RelationStrategy.ts'
import { pickerTargets } from './editorTargets.ts'

interface CitationRow {
  inline:       boolean | null
  sourceId:     string | null
  sourceTitle:  string | null
  sourceUrl:    string | null
  sourceAuthor: string | null
}

export interface SectionRow {
  order:       number | null
  content:     string | null
  citations:   CitationRow[]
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

interface EntryRow {
  targetSlug: string
  targetName: string
  startDate:  string | null
  endDate:    string | null
  role?:      string | null
  passed?:    boolean | null
  sections:   SectionRow[]
}

function rowToEntry(r: EntryRow, opts: { includeRole: boolean; includePassed: boolean }): RelationEntry {
  const entry: RelationEntry = {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      r.startDate,
    endDate:        r.endDate,
    sections:       (r.sections ?? []).map(rowToSection),
    hasDescription: (r.sections ?? []).length > 0,
  }
  if (opts.includeRole)   entry.role   = r.role   ?? null
  if (opts.includePassed) entry.passed = r.passed ?? null
  return entry
}

async function saveNoteForPair(
  personSlug: string,
  targetSlug: string,
  endpoint:   'membership-note' | 'attendance-note' | 'incident-note' | 'operation-note',
  sections:   Section[],
  send:       Send = authFetch,
): Promise<void> {
  const payload = {
    sections: [...sections].sort((a, b) => a.order - b.order).map(s => ({
      order:         s.order,
      content:       s.content,
      citations:     s.citations.map(c => ({ inline: c.inline, sourceId: c.source.id })),
      sourcedFromId: s.sourcedFrom?.id ?? null,
    })),
  }
  const res = await send(
    `/api/admin/person/${encodeURIComponent(personSlug)}/${endpoint}/${encodeURIComponent(targetSlug)}`,
    {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(payload),
    },
  )
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error ?? `HTTP ${res.status} on note for ${targetSlug}`)
  }
}

export const MembershipStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.membershipUnits'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<EntryRow>('relation.personMemberships', { slug: personSlug })
    return rows.map(r => rowToEntry(r, { includeRole: true, includePassed: false }))
  },
  async saveEntries(personSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/person/${encodeURIComponent(personSlug)}/memberships`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        memberships: entries.map(e => ({
          unitSlug:  e.targetSlug,
          role:      e.role ?? null,
          startDate: e.startDate,
          endDate:   e.endDate,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote(personSlug, targetSlug, sections, send) {
    return saveNoteForPair(personSlug, targetSlug, 'membership-note', sections, send)
  },
  targetRoute(entry) { return `/district/${entry.targetSlug}` },
}

export const AttendanceStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.courses'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<EntryRow>('relation.personAttendances', { slug: personSlug })
    return rows.map(r => rowToEntry(r, { includeRole: false, includePassed: true }))
  },
  async saveEntries(personSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/person/${encodeURIComponent(personSlug)}/attendances`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attendances: entries.map(e => ({
          unitSlug:  e.targetSlug,
          startDate: e.startDate,
          endDate:   e.endDate,
          passed:    e.passed ?? null,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote(personSlug, targetSlug, sections, send) {
    return saveNoteForPair(personSlug, targetSlug, 'attendance-note', sections, send)
  },
  targetRoute(entry) { return `/district/${entry.targetSlug}` },
}

/**
 * Incident relation — Person is INVOLVED_IN one or more Incidents. Unlike
 * Medlemskap/Kurs, the target is an Incident node (not a Unit) and has its
 * own date. The Person→Incident edge itself carries no metadata; the per-
 * person note lives on a Description attached via HAS_INCIDENT_NOTE.
 */
export const IncidentStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.incidents'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<EntryRow>('relation.personIncidents', { slug: personSlug })
    return rows.map(r => rowToEntry(r, { includeRole: false, includePassed: false }))
  },
  async saveEntries(personSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/person/${encodeURIComponent(personSlug)}/incidents`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidents: entries.map(e => ({ incidentSlug: e.targetSlug })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote(personSlug, targetSlug, sections, send) {
    return saveNoteForPair(personSlug, targetSlug, 'incident-note', sections, send)
  },
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/**
 * Operation relation — Person PARTICIPATED_IN one or more Operations. An
 * Operation is a named mission (codeName) that groups Incidents. The
 * person-side edge is independent of incident involvement: Jan often knows
 * someone was part of Gunnerside without having a specific incident tied
 * to that person.
 */
export const OperationStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.operations'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<EntryRow>('relation.personOperations', { slug: personSlug })
    return rows.map(r => rowToEntry(r, { includeRole: false, includePassed: false }))
  },
  async saveEntries(personSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/person/${encodeURIComponent(personSlug)}/operations`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operations: entries.map(e => ({ operationSlug: e.targetSlug })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote(personSlug, targetSlug, sections, send) {
    return saveNoteForPair(personSlug, targetSlug, 'operation-note', sections, send)
  },
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/**
 * Inverse relation — PersonInvolvementStrategy is used from the Incident
 * side: given an Incident slug (parentSlug), list the Persons who are
 * INVOLVED_IN it. Uses the same Description nodes as IncidentStrategy;
 * the note is person-scoped regardless of which side edits it.
 */
interface PersonEntryRow {
  targetSlug: string
  targetName: string
  sections:   SectionRow[]
}

function personRowToEntry(r: PersonEntryRow): RelationEntry {
  return {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      null,
    endDate:        null,
    sections:       (r.sections ?? []).map(rowToSection),
    hasDescription: (r.sections ?? []).length > 0,
  }
}

export const PersonInvolvementStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.persons'),
  async fetchEntries(incidentSlug) {
    const rows = await readQuery<PersonEntryRow>('relation.incidentPersons', { slug: incidentSlug })
    return rows.map(personRowToEntry)
  },
  async saveEntries(incidentSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/incident/${encodeURIComponent(incidentSlug)}/persons`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        persons: entries.map(e => ({ personSlug: e.targetSlug })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  // saveNote flips the pivot — the note is stored on Person side, so the
  // person-note endpoint (incident-note) does the work. incidentSlug is the
  // "parent" here, targetSlug the person slug.
  async saveNote(incidentSlug, personSlug, sections) {
    const payload = {
      sections: [...sections].sort((a, b) => a.order - b.order).map(s => ({
        order:         s.order,
        content:       s.content,
        citations:     s.citations.map(c => ({ inline: c.inline, sourceId: c.source.id })),
        sourcedFromId: s.sourcedFrom?.id ?? null,
      })),
    }
    const res = await authFetch(
      `/api/admin/person/${encodeURIComponent(personSlug)}/incident-note/${encodeURIComponent(incidentSlug)}`,
      {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      },
    )
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status} on note for ${personSlug}`)
    }
  },
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}

/**
 * Inverse — PersonParticipationStrategy, used from the Operation side.
 * Mirrors PersonInvolvementStrategy but for PARTICIPATED_IN.
 */
export const PersonParticipationStrategy: RelationStrategy = {
  fetchTargets: () => PersonInvolvementStrategy.fetchTargets(),
  async fetchEntries(operationSlug) {
    const rows = await readQuery<PersonEntryRow>('relation.operationPersons', { slug: operationSlug })
    return rows.map(personRowToEntry)
  },
  async saveEntries(operationSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/operation/${encodeURIComponent(operationSlug)}/persons`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ persons: entries.map(e => ({ personSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  async saveNote(operationSlug, personSlug, sections, send) {
    return saveNoteForPair(personSlug, operationSlug, 'operation-note', sections, send)
  },
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}

/**
 * Inverse — UnitMembersStrategy, used from the Unit (non-course) side.
 * Person row carries role + dates from the MEMBER_OF edge.
 */
interface PersonMemberRow extends PersonEntryRow {
  role:      string | null
  startDate: string | null
  endDate:   string | null
}

function personMemberRowToEntry(r: PersonMemberRow): RelationEntry {
  return {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      r.startDate,
    endDate:        r.endDate,
    role:           r.role ?? null,
    sections:       (r.sections ?? []).map(rowToSection),
    hasDescription: (r.sections ?? []).length > 0,
  }
}

export const UnitMembersStrategy: RelationStrategy = {
  fetchTargets: () => PersonInvolvementStrategy.fetchTargets(),
  async fetchEntries(unitSlug) {
    const rows = await readQuery<PersonMemberRow>('relation.unitMembers', { slug: unitSlug })
    return rows.map(personMemberRowToEntry)
  },
  async saveEntries(unitSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/unit/${encodeURIComponent(unitSlug)}/members`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        members: entries.map((e, i) => ({
          personSlug: e.targetSlug,
          role:       e.role ?? null,
          order:      i + 1,
          startDate:  e.startDate,
          endDate:    e.endDate,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  async saveNote(unitSlug, personSlug, sections, send) {
    return saveNoteForPair(personSlug, unitSlug, 'membership-note', sections, send)
  },
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}

/**
 * Inverse — UnitAttendeesStrategy, used from the course-Unit side.
 * Person row carries passed + dates from the ATTENDED edge.
 */
interface PersonAttendeeRow extends PersonEntryRow {
  passed:    boolean | null
  startDate: string | null
  endDate:   string | null
}

function personAttendeeRowToEntry(r: PersonAttendeeRow): RelationEntry {
  return {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      r.startDate,
    endDate:        r.endDate,
    passed:         r.passed ?? null,
    sections:       (r.sections ?? []).map(rowToSection),
    hasDescription: (r.sections ?? []).length > 0,
  }
}

export const UnitAttendeesStrategy: RelationStrategy = {
  fetchTargets: () => PersonInvolvementStrategy.fetchTargets(),
  async fetchEntries(unitSlug) {
    const rows = await readQuery<PersonAttendeeRow>('relation.unitAttendees', { slug: unitSlug })
    return rows.map(personAttendeeRowToEntry)
  },
  async saveEntries(unitSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/unit/${encodeURIComponent(unitSlug)}/attendees`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attendees: entries.map((e, i) => ({
          personSlug: e.targetSlug,
          order:      i + 1,
          passed:     e.passed ?? null,
          startDate:  e.startDate,
          endDate:    e.endDate,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  async saveNote(unitSlug, personSlug, sections, send) {
    return saveNoteForPair(personSlug, unitSlug, 'attendance-note', sections, send)
  },
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}

/**
 * Hierarchy strategies — structure edits on EventDetail. None of these
 * carry person-scoped descriptions; saveNote is a no-op.
 */

async function noopSaveNote(): Promise<void> { /* hierarchy relations have no description notes */ }

interface HierarchyRow {
  targetSlug: string
  targetName: string
}

function hierarchyRowToEntry(r: HierarchyRow): RelationEntry {
  return {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      null,
    endDate:        null,
    sections:       [],
    hasDescription: false,
  }
}

const fetchIncidentOptions = pickerTargets('picker.incidents')

const fetchOperationOptions = pickerTargets('picker.operations')

const fetchOrganizationOptions = pickerTargets('picker.organizations')

const fetchUnitOptions = pickerTargets('picker.units')

const fetchLocationOptions = pickerTargets('picker.locations')

const fetchStationOptions = pickerTargets('picker.stations')

/**
 * Single-target edge strategy factory. Used for all six location/station
 * slots (Operation FROM/TO/FROM_STATION/TO_STATION + Incident AT/AT_STATION).
 * Each instance is a list strategy with 0..1 cardinality so RelationListEditor
 * works unchanged; saveEntries packs the first slug as the body field.
 *
 * `endpointPath(slug)` returns the URL path. `bodyField` is the JSON key
 * the backend expects ('locationSlug' | 'stationSlug'). `route` is the
 * targetRoute prefix.
 */
function singleEdgeStrategy(opts: {
  fetchTargets: () => Promise<RelationTarget[]>
  query:        string  // the named query that reads the slot (`relation.operationFromLocation`, …)
  endpointPath: (parentSlug: string) => string
  bodyField:    'locationSlug' | 'stationSlug'
  routePrefix:  string
}): RelationStrategy {
  return {
    fetchTargets: opts.fetchTargets,
    async fetchEntries(parentSlug) {
      const rows = await readQuery<HierarchyRow>(opts.query, { slug: parentSlug })
      return rows.map(hierarchyRowToEntry)
    },
    async saveEntries(parentSlug, entries, send = authFetch) {
      const targetSlug = entries[0]?.targetSlug ?? null
      const res = await send(opts.endpointPath(parentSlug), {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ [opts.bodyField]: targetSlug }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string }
        throw new Error(body.error ?? `HTTP ${res.status}`)
      }
    },
    saveNote: noopSaveNote,
    targetRoute(entry) { return `${opts.routePrefix}/${entry.targetSlug}` },
  }
}

/* ── Operation location/station slots ─────────────────────────── */

export const OperationFromLocationStrategy = singleEdgeStrategy({
  fetchTargets: fetchLocationOptions,
  query:        'relation.operationFromLocation',
  endpointPath: s => `/api/admin/operation/${encodeURIComponent(s)}/from-location`,
  bodyField:    'locationSlug',
  routePrefix:  '/location',
})

export const OperationToLocationStrategy = singleEdgeStrategy({
  fetchTargets: fetchLocationOptions,
  query:        'relation.operationToLocation',
  endpointPath: s => `/api/admin/operation/${encodeURIComponent(s)}/to-location`,
  bodyField:    'locationSlug',
  routePrefix:  '/location',
})

export const OperationFromStationStrategy = singleEdgeStrategy({
  fetchTargets: fetchStationOptions,
  query:        'relation.operationFromStation',
  endpointPath: s => `/api/admin/operation/${encodeURIComponent(s)}/from-station`,
  bodyField:    'stationSlug',
  routePrefix:  '/station',
})

export const OperationToStationStrategy = singleEdgeStrategy({
  fetchTargets: fetchStationOptions,
  query:        'relation.operationToStation',
  endpointPath: s => `/api/admin/operation/${encodeURIComponent(s)}/to-station`,
  bodyField:    'stationSlug',
  routePrefix:  '/station',
})

/* ── Incident single AT slots ─────────────────────────────────── */

export const IncidentAtLocationStrategy = singleEdgeStrategy({
  fetchTargets: fetchLocationOptions,
  query:        'relation.incidentAtLocation',
  endpointPath: s => `/api/admin/incident/${encodeURIComponent(s)}/at-location`,
  bodyField:    'locationSlug',
  routePrefix:  '/location',
})

export const IncidentAtStationStrategy = singleEdgeStrategy({
  fetchTargets: fetchStationOptions,
  query:        'relation.incidentAtStation',
  endpointPath: s => `/api/admin/incident/${encodeURIComponent(s)}/at-station`,
  bodyField:    'stationSlug',
  routePrefix:  '/station',
})

/** Children of an Incident — (parent:Incident)-[:RELATED_TO {kind:'contains'}]->(child:Incident). */
export const SubIncidentsStrategy: RelationStrategy = {
  fetchTargets: fetchIncidentOptions,
  async fetchEntries(parentSlug) {
    const rows = await readQuery<HierarchyRow>('relation.subIncidents', { slug: parentSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(parentSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/incident/${encodeURIComponent(parentSlug)}/sub-incidents`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ children: entries.map(e => ({ incidentSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/** Children of an Operation — (parent:Operation)-[:RELATED_TO {kind:'contains'}]->(child:Operation). */
export const SubOperationsStrategy: RelationStrategy = {
  fetchTargets: fetchOperationOptions,
  async fetchEntries(parentSlug) {
    const rows = await readQuery<HierarchyRow>('relation.subOperations', { slug: parentSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(parentSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/operation/${encodeURIComponent(parentSlug)}/sub-operations`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ children: entries.map(e => ({ operationSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/** Incidents inside an Operation — (op:Operation)-[:RELATED_TO {kind:'contains'}]->(i:Incident). */
export const OperationIncidentsStrategy: RelationStrategy = {
  fetchTargets: fetchIncidentOptions,
  async fetchEntries(operationSlug) {
    const rows = await readQuery<HierarchyRow>('relation.operationIncidents', { slug: operationSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(operationSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/operation/${encodeURIComponent(operationSlug)}/incidents`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ incidents: entries.map(e => ({ incidentSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/**
 * IncidentInOperationStrategy — the (single) parent Operation that contains
 * this Incident via RELATED_TO {kind:'contains'}. Modelled as a list
 * strategy with a 0-or-1 cardinality so it reuses RelationListEditor; the
 * backend takes a single operationSlug (or null to detach).
 */
export const IncidentInOperationStrategy: RelationStrategy = {
  fetchTargets: fetchOperationOptions,
  async fetchEntries(incidentSlug) {
    const rows = await readQuery<HierarchyRow>('relation.incidentOperation', { slug: incidentSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(incidentSlug, entries, send = authFetch) {
    const opSlug = entries[0]?.targetSlug ?? null
    const res = await send(`/api/admin/incident/${encodeURIComponent(incidentSlug)}/in-operation`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operationSlug: opSlug }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/**
 * OperationOrganizationsStrategy — Organizations orchestrating an
 * Operation via ORCHESTRATED_BY. Multi-target list.
 */
export const OperationOrganizationsStrategy: RelationStrategy = {
  fetchTargets: fetchOrganizationOptions,
  async fetchEntries(operationSlug) {
    const rows = await readQuery<HierarchyRow>('relation.operationOrganizations', { slug: operationSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(operationSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/operation/${encodeURIComponent(operationSlug)}/organizations`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizations: entries.map(e => ({ organizationSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/organization/${entry.targetSlug}` },
}

/**
 * OutlineMentionsStrategy — the people an Outline mentions, (Outline)-[:MENTIONS]->(Person) (#389).
 * A plain link: no role, dates or note. The names are what the page lists as «Omtalte personer».
 */
export const OutlineMentionsStrategy: RelationStrategy = {
  fetchTargets: () => PersonInvolvementStrategy.fetchTargets(),
  async fetchEntries(outlineSlug) {
    const rows = await readQuery<HierarchyRow>('relation.outlineMentions', { slug: outlineSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(outlineSlug, entries) {
    const res = await authFetch(`/api/admin/outline/${encodeURIComponent(outlineSlug)}/people`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ people: entries.map(e => e.targetSlug) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}

/**
 * OperationUnitsStrategy — Units participating in an Operation via
 * (Unit)-[:PARTICIPATED_IN]->(Operation). Independent of orchestrating
 * orgs — RAF squadrons, Norwegian patrols, Wehrmacht pursuers can all
 * attach to the same op.
 */
export const OperationUnitsStrategy: RelationStrategy = {
  fetchTargets: fetchUnitOptions,
  async fetchEntries(operationSlug) {
    const rows = await readQuery<HierarchyRow>('relation.operationUnits', { slug: operationSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(operationSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/operation/${encodeURIComponent(operationSlug)}/units`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ units: entries.map(e => ({ unitSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/district/${entry.targetSlug}` },
}

/**
 * EventTransportStrategy — Transport (aircraft, vessels) used in an
 * Operation or Incident via (event)-[:USED]->(Transport). Same slot for
 * both kinds; the endpoint matches either label.
 */
const fetchTransportOptions = pickerTargets('picker.transport')

export const EventTransportStrategy: RelationStrategy = {
  fetchTargets: fetchTransportOptions,
  async fetchEntries(eventSlug) {
    const rows = await readQuery<HierarchyRow>('relation.eventTransport', { slug: eventSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(eventSlug, entries, send = authFetch) {
    const res = await send(`/api/admin/event/${encodeURIComponent(eventSlug)}/transport`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transport: entries.map(e => ({ transportSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/transport/${entry.targetSlug}` },
}

/**
 * OrganizationUnitsStrategy — PART_OF edges from Unit to Organization.
 * Used on OrganizationDetail to edit Underavdelinger. Edge carries role +
 * order. Description is modelled as a Description node owned by the
 * Organization:
 *   (o:Organization)-[:HAS_MEMBER_UNIT_NOTE]->(d:Description)-[:ABOUT_UNIT]->(u:Unit)
 * sourceRefs on existing edges are preserved by the backend (MERGE + SET
 * named fields only).
 */
interface UnitPartOfRow {
  targetSlug: string
  targetName: string
  role:       string | null
  order:      number | null
  sections:   SectionRow[] | null
}

function unitPartOfRowToEntry(r: UnitPartOfRow): RelationEntry {
  const sections = (r.sections ?? []).map(rowToSection)
  return {
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      null,
    endDate:        null,
    role:           r.role ?? null,
    order:          r.order ?? null,
    sections,
    hasDescription: sections.length > 0,
  }
}

export const OrganizationUnitsStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.units'),
  async fetchEntries(orgSlug) {
    const rows = await readQuery<UnitPartOfRow>('relation.organizationUnits', { slug: orgSlug })
    return rows.map(unitPartOfRowToEntry)
  },
  async saveEntries(orgSlug, entries) {
    const res = await authFetch(`/api/admin/organization/${encodeURIComponent(orgSlug)}/units`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        units: entries.map((e, i) => ({
          unitSlug: e.targetSlug,
          role:     e.role ?? null,
          order:    i + 1,
        })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  async saveNote(orgSlug, unitSlug, sections) {
    const payload = {
      sections: [...sections].sort((a, b) => a.order - b.order).map(s => ({
        order:         s.order,
        content:       s.content,
        citations:     s.citations.map(c => ({ inline: c.inline, sourceId: c.source.id })),
        sourcedFromId: s.sourcedFrom?.id ?? null,
      })),
    }
    const res = await authFetch(
      `/api/admin/organization/${encodeURIComponent(orgSlug)}/member-unit-note/${encodeURIComponent(unitSlug)}`,
      {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      },
    )
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status} on note for ${unitSlug}`)
    }
  },
  targetRoute(entry) { return `/district/${entry.targetSlug}` },
}

/**
 * Editable strategies for the Organization page's "Operasjoner" /
 * "Hendelser" sections — manage the ORCHESTRATED_BY edge set from this
 * Org's child events.
 *
 * The "+ Opprett ny" affordance inside the picker jumps to
 * AdminEventNewView with `?forOrg=`, which creates the event AND wires
 * the edge in the same transaction.
 */
async function noteIsNoop(): Promise<void> { /* no description note on these edges */ }

export const OrgOperationsStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.operations'),
  async fetchEntries(orgSlug) {
    const rows = await readQuery<{ targetSlug: string; targetName: string; startDate: string | null; endDate: string | null }>('relation.organizationOperations', { slug: orgSlug })
    return rows.map(r => ({
      targetSlug:     r.targetSlug,
      targetName:     r.targetName,
      startDate:      r.startDate,
      endDate:        r.endDate,
      sections:       [],
      hasDescription: false,
    }))
  },
  async saveEntries(orgSlug, entries) {
    const res = await authFetch(`/api/admin/organization/${encodeURIComponent(orgSlug)}/operations`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operations: entries.map(e => ({ operationSlug: e.targetSlug })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noteIsNoop,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

export const OrgIncidentsStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.incidents'),
  async fetchEntries(orgSlug) {
    const rows = await readQuery<{ targetSlug: string; targetName: string; date: string | null }>('relation.organizationIncidents', { slug: orgSlug })
    return rows.map(r => ({
      targetSlug:     r.targetSlug,
      targetName:     r.targetName,
      startDate:      r.date,
      endDate:        null,
      sections:       [],
      hasDescription: false,
    }))
  },
  async saveEntries(orgSlug, entries) {
    const res = await authFetch(`/api/admin/organization/${encodeURIComponent(orgSlug)}/incidents`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        incidents: entries.map(e => ({ incidentSlug: e.targetSlug })),
      }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noteIsNoop,
  targetRoute(entry) { return `/events/${entry.targetSlug}` },
}

/**
 * Equipment pairing — (a:EquipmentType)-[:PAIRED_WITH]-(b:EquipmentType).
 * Symmetric: read in both directions, saved as one outgoing edge per pair
 * (the endpoint clears edges either way before recreating).
 */
export const EquipmentPairedStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.equipment'),
  async fetchEntries(parentSlug) {
    const rows = await readQuery<HierarchyRow>('relation.equipmentPaired', { slug: parentSlug })
    return rows.map(hierarchyRowToEntry)
  },
  async saveEntries(parentSlug, entries) {
    const res = await authFetch(`/api/admin/equipment/${encodeURIComponent(parentSlug)}/paired`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paired: entries.map(e => ({ equipmentSlug: e.targetSlug })) }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  },
  saveNote: noopSaveNote,
  targetRoute(entry) { return `/equipment/${entry.targetSlug}` },
}
