/**
 * useEventsList — Neo4j-backed list of Incident + Operation nodes.
 *
 * Returns the same `IdbEvent`-shaped rows the Sanity-IDB list emitted,
 * so EventsView's filtering, virtual scroll, and thumbnail rendering
 * keep working without further changes when this swaps in.
 *
 * Thumbnail is read from the first HAS_IMAGE → Source(kind='photograph')
 * if any; otherwise undefined and the list shows the placeholder.
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { PART, softPartsOf } from '../utils/settled.ts'
import type { EntityState, IdbEvent, IdbEventDetail } from '../types/idb.ts'

interface EventRow {
  slug:         string
  title:        string | null
  date:         string | null
  organization: string | null
  district:     string | null
  thumbnailUrl: string | null
  state?:       EntityState
  changed?:     boolean
}

export function useEventsList() {
  const events  = ref<IdbEvent[]>([])
  const loading = ref(false)
  const loaded  = ref(false)

  async function fetchRows(): Promise<IdbEvent[]> {
    const rows = await readQuery<EventRow>('eventlist.all')
    return rows
      .filter((r) => r.slug && r.title)
      .map((r): IdbEvent => ({
        _id:          r.slug,
        slug:         r.slug,
        title:        r.title!,
        date:         r.date         ?? undefined,
        organization: r.organization ?? undefined,
        district:     r.district     ?? undefined,
        thumbnailUrl: r.thumbnailUrl ?? undefined,
        state:        r.state,
        changed:      r.changed,
      }))
  }

  /** Read the list again after an admin write, keeping it on screen. One that fails leaves the rows as they were. */
  async function refresh(): Promise<void> {
    if (!loaded.value) return
    try { events.value = await fetchRows() } catch (e) { console.error('[events] list', e) }
  }

  async function init(): Promise<void> {
    if (loaded.value || loading.value) return
    loading.value = true
    try {
      events.value = await fetchRows()
      loaded.value = true
    } finally {
      loading.value = false
    }
  }

  /**
   * Patch a cached row after a slug rename. The list is fetched once per
   * EventsView mount, so without this the renamed event is unreachable by
   * its new slug until a full reload.
   */
  function renameEvent(oldSlug: string, newSlug: string): void {
    const row = events.value.find(e => e.slug === oldSlug)
    if (!row) return
    row.slug = newSlug
    row._id  = newSlug
  }

  return { events, loading, init, refresh, renameEvent }
}

export interface EventLink { _key: string; title?: string; link: string; sourceId?: string; sourceType?: string | null }

/** Same shape as Sanity's `links` array, which is what the pages read. */
export function toEventLinks(rows: { id: string | null; title: string | null; url: string | null; type?: string | null }[]): EventLink[] {
  return rows.map(l => ({
    _key:  l.id ?? l.url!,
    title: l.title?.trim() || undefined,
    link:  l.url!.trim(),
    sourceId:   l.id ?? undefined,
    sourceType: l.type,
  }))
}

/**
 * One-shot Neo4j detail fetch for a single Incident/Operation slug,
 * shaped as IdbEventDetail so EventPanel can consume it without
 * conditional rendering. Returns null when the node doesn't exist, and throws when that
 * could not be asked (#530). Any other query may fail on its own: `failed` names it.
 *
 * Used as a fallback when Sanity-IDB has no entry for the slug.
 */
export async function fetchEventDetailFromNeo4j(slug: string): Promise<{ detail: IdbEventDetail; failed: string[] } | null> {
  const headRows = await readQuery<{
    kind: 'operation' | 'incident'
    title: string | null
    date: string | null
    organization: string | null
    district: string | null
  }>('event.head', { slug })
  const head = headRows[0]
  if (!head) return null

  // The server holds one query per kind (`event.operationSections`, `event.incidentSections`, …).
  // Incidents collapsed FROM/TO into a single AT (location + station). The IDB shape
  // still has only locationFrom/stationFrom slots, so the AT edge maps in
  // there for incidents — EventPanel relabels by `event.kind`.
  const op = head.kind === 'operation'
  const q = (what: string) => `event.${head.kind}${what}`
  const none = Promise.resolve([] as { slug: string; title: string }[])
  const failed: string[] = []
  const soft = softPartsOf(failed)
  const read = <T>(label: string, name: string) => soft(label, readQuery<T>(name, { slug }), [])

  const [descRows, locFromRows, locToRows, stFromRows, stToRows, peopleRows, galleryRows, linkRows] = await Promise.all([
    read<{ content: string | null }>(PART.description, q('Sections')),
    read<{ slug: string; title: string }>(PART.place, op ? q('FromLocation') : 'event.incidentAtLocation'),
    op ? read<{ slug: string; title: string }>(PART.place, q('ToLocation')) : none,
    read<{ slug: string; title: string }>(PART.base, op ? q('FromStation') : 'event.incidentAtStation'),
    op ? read<{ slug: string; title: string }>(PART.base, q('ToStation')) : none,
    read<{ slug: string; name: string }>(PART.people, q('People')),
    read<{ id: string; url: string | null; caption: string | null }>(PART.gallery, q('Gallery')),
    read<{ id: string | null; title: string | null; url: string | null }>(PART.links, q('Links')),
  ])

  // Synthesize PT description blocks from the Description content
  // strings (each Description holds a JSON-stringified PT array).
  const description: unknown[] = []
  for (const r of descRows) {
    if (!r.content) continue
    try {
      const blocks = JSON.parse(r.content) as unknown[]
      for (const b of blocks) description.push(b)
    } catch { /* skip malformed */ }
  }

  const links = toEventLinks(linkRows)

  const gallery = galleryRows.map((g) => ({
    _key:    g.id,
    url:     g.url,
    caption: g.caption,
  }))

  const detail = {
    _id:          slug,
    title:        head.title ?? slug,
    slug,
    kind:         head.kind,
    date:         head.date ?? undefined,
    organization: head.organization ?? undefined,
    district:     head.district     ?? undefined,
    description: description.length ? description : undefined,
    locationFrom: locFromRows[0] ?? undefined,
    locationTo:   locToRows[0]   ?? undefined,
    stationFrom:  stFromRows[0]  ?? undefined,
    stationTo:    stToRows[0]    ?? undefined,
    people:       peopleRows.length ? peopleRows : undefined,
    gallery:      gallery.length    ? gallery    : undefined,
    links:        links.length      ? links      : undefined,
    thumbnailUrl: gallery[0]?.url ?? undefined,
  } as IdbEventDetail
  return { detail, failed }
}
