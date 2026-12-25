import { openDB, type IDBPDatabase, type DBSchema } from 'idb'
import { ref, watch } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { audienceFor, cacheState, lastAdminWriteAt, type Audience } from './cacheFreshness.ts'
import { currentRole, ensureUser } from './useAuth.ts'
import type { EntityState, IdbLocation, IdbStation, IdbPerson, IdbEvent, IdbTransport, IdbOutline, IdbCache, SavedPosition, SavedMapState } from '../types/idb.ts'

interface MilorgDB extends DBSchema {
  cache: {
    key: string
    value: IdbCache
  }
  userPosition: {
    key: 'current'
    value: SavedPosition
  }
  mapState: {
    key: 'current'
    value: SavedMapState
  }
}

const DB_NAME = 'milorg-v7'
const DB_VERSION = 1
const STORE = 'cache' as const
// The cached lists are kept per audience (#381): an editor's hold drafts, a visitor's do not. The key bumped when
// they were split. v19 was one list for everyone, written by whoever opened the app: an editor's device may hold
// drafts in it, so it is deleted, not read.
const CACHE_KEY_PREFIX = 'v21-audience'
const cacheKeyFor = (audience: Audience) => `${CACHE_KEY_PREFIX}:${audience}`
const OLD_CACHE_KEYS = ['v19-station-names', 'v20-audience:editor', 'v20-audience:visitor']

// Store the Promise, not the resolved value — safe against concurrent callers.
// Reset to null on rejection so the next caller can retry.
let dbPromise: Promise<IDBPDatabase<MilorgDB>> | null = null

function getDb(): Promise<IDBPDatabase<MilorgDB>> {
  if (!dbPromise) {
    dbPromise = openDB<MilorgDB>(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('cache'))        database.createObjectStore('cache')
        if (!database.objectStoreNames.contains('userPosition')) database.createObjectStore('userPosition')
        if (!database.objectStoreNames.contains('mapState'))     database.createObjectStore('mapState')
      },
    }).catch(err => {
      console.error('[IDB] openDB failed:', err)
      dbPromise = null   // allow retry
      throw err
    })
  }
  return dbPromise
}

async function readCache(audience: Audience): Promise<IdbCache | null> {
  const database = await getDb()
  return (await database.get(STORE, cacheKeyFor(audience))) ?? null
}

async function writeCache(audience: Audience, cache: IdbCache): Promise<void> {
  const database = await getDb()
  await database.put(STORE, cache, cacheKeyFor(audience))
}

/** Remove what must not stay on the device: the old shared list, and an editor's list once the editor is gone. */
async function dropCaches(keys: string[]): Promise<void> {
  try {
    const database = await getDb()
    await Promise.all(keys.map(k => database.delete(STORE, k)))
  } catch (e) {
    console.error('[IDB] dropCaches failed:', e)
  }
}

export async function readUserPosition(): Promise<SavedPosition | null> {
  const database = await getDb()
  return (await database.get('userPosition', 'current')) ?? null
}

export async function saveUserPosition(pos: SavedPosition): Promise<void> {
  const database = await getDb()
  await database.put('userPosition', pos, 'current')
}

export async function readMapState(): Promise<SavedMapState | null> {
  const database = await getDb()
  return (await database.get('mapState', 'current')) ?? null
}

export async function saveMapState(state: SavedMapState): Promise<void> {
  const database = await getDb()
  await database.put('mapState', state, 'current')
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    !isNaN(lat) && !isNaN(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
    !(lat === 0 && lng === 0)
  )
}

// ── Neo4j-backed cache build ─────────────────────────────────────────────
// Same IdbCache output shape as the original Sanity fetch so all consumers
// (MapView, PeopleView, EventsView, every detail page) work unchanged.
//
// Coverage gaps vs the prior Sanity build (filled by future rounds):
//   - thumbnailUrl: always undefined (galleries not migrated yet — round-5
//     image work moves them to R2 with proper Source nodes)
//   - description: undefined for Person/Location/Station/Transport (those
//     descriptions weren't migrated yet; only Page/Unit/Org/Incident have
//     Description nodes today). Detail views render whatever's there.
//   - outlines: empty array (the Sanity "outline" concept is now split into
//     Article/Operation/EquipmentType/Source — see Registre's Informasjon
//     category for the new home)
//   - person.locations / person.stations: empty arrays
//     (these were Sanity reverse-refs; equivalent graph edges TBD)

interface IncidentRow {
  _id: string
  slug: string
  title: string
  date: string | null
  organization: string | null
  district: string | null
  state?: EntityState
}

/** Neo4j returns null for a missing value; the cache's shapes use optional fields. */
function toIdbEvent(e: IncidentRow): IdbEvent {
  return {
    _id: e._id, title: e.title, slug: e.slug,
    date: e.date ?? undefined, organization: e.organization ?? undefined, district: e.district ?? undefined,
    state: e.state,
  }
}

/** One fetch at a time per audience, however many callers ask (App and a page both start the cache). */
const inflight = new Map<Audience, Promise<IdbCache>>()

function fetchFromNeo4j(audience: Audience): Promise<IdbCache> {
  let p = inflight.get(audience)
  if (!p) {
    p = buildCache().finally(() => { inflight.delete(audience) })
    inflight.set(audience, p)
  }
  return p
}

async function buildCache(): Promise<IdbCache> {
  const [
    rawLocations, rawStations, rawPeople, rawTransport,
    rawEvents, rawOrgs, rawDistricts,
  ] = await Promise.all([
    readQuery<{ _id: string; state?: EntityState; slug: string; title: string; lat: number; lng: number; events: IncidentRow[] }>('sitecache.locations'),
    readQuery<{ _id: string; state?: EntityState; slug: string; title: string; type: string | null; names: string[]; lat: number; lng: number; events: IncidentRow[] }>('sitecache.stations'),
    readQuery<{ _id: string; state?: EntityState; slug: string; name: string; secretName: string | null; home: string | null; birthYear: number | null; events: IncidentRow[]; changed?: boolean }>('sitecache.people'),
    readQuery<{ _id: string; state?: EntityState; slug: string; name: string; type: string | null; unit: string | null; regser: string | null; reserve: string | null; events: IncidentRow[] }>('sitecache.transport'),
    // Lean events — for the global event list (timeline, filters, etc.).
    readQuery<IncidentRow>('sitecache.events'),
    readQuery<{ name: string; color: string | null }>('sitecache.orgColors'),
    // District colours: for each district, its most-frequent org's colour.
    readQuery<{ district: string; color: string }>('sitecache.districtColors'),
  ])

  const orgColors: Record<string, string> = {}
  for (const r of rawOrgs) if (r.color) orgColors[r.name] = r.color

  const districtColors: Record<string, string> = {}
  for (const r of rawDistricts) districtColors[r.district] = r.color

  const events: IdbEvent[] = rawEvents.map(e => ({
    _id: e._id, title: e.title, slug: e.slug, date: e.date ?? '',
    organization: e.organization ?? undefined,
    district: e.district ?? undefined,
    thumbnailUrl: undefined,
    state: e.state,
  }))

  return {
    version: 1,
    indexedAt: new Date().toISOString(),
    locations: rawLocations
      .filter(l => isValidCoord(l.lat, l.lng))
      .map((l): IdbLocation => ({
        _id: l._id, state: l.state, title: l.title, slug: l.slug,
        lat: l.lat, lng: l.lng,
        events: l.events.map(toIdbEvent),
        organizations: [...new Set(l.events.map(e => e.organization).filter((x): x is string => Boolean(x)))],
        districts:     [...new Set(l.events.map(e => e.district).filter((x): x is string => Boolean(x)))],
      })),
    stations: rawStations
      .filter(s => isValidCoord(s.lat, s.lng))
      .map((s): IdbStation => ({
        _id: s._id, state: s.state, title: s.title, slug: s.slug, type: s.type ?? undefined,
        names: s.names?.length ? s.names : undefined,
        lat: s.lat, lng: s.lng,
        events: s.events.map(toIdbEvent),
      })),
    people: rawPeople.map(p => ({
      _id: p._id, state: p.state, changed: p.changed, name: p.name, slug: p.slug,
      secretName: p.secretName ?? undefined,
      home: p.home ?? undefined,
      birthYear: p.birthYear ?? undefined,
      description: undefined, descriptionHtml: undefined,
      thumbnailUrl: undefined,
      events: p.events,
    } as unknown as IdbPerson)),
    events,
    transport: rawTransport
      .map(t => ({
        _id: t._id, state: t.state, name: t.name, slug: t.slug, type: t.type ?? undefined,
        unit: t.unit ?? undefined,
        regser: t.regser ?? undefined,
        reserve: t.reserve ?? undefined,
        description: undefined, thumbnailUrl: undefined,
        events: t.events,
      } as unknown as IdbTransport))
      .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'nb')),
    outlines: [] as IdbOutline[],
    orgColors,
    districtColors,
  }
}

/** Bumped when the audience changes (sign-in, sign-out, an expired session); every open cache watches it. */
const audienceVersion = ref(0)

// Leaving editor mode removes the editor's stored list from the device, so a drafts-holding list never outlives the
// session that was allowed to see it. Module level: it must run whichever page happens to be open.
watch(() => audienceFor(currentRole()), (now, was) => {
  if (was === 'editor' && now === 'visitor') void dropCaches([cacheKeyFor('editor')])
  audienceVersion.value++
})

export function useLocationCache() {
  const locations = ref<IdbLocation[]>([])
  const stations = ref<IdbStation[]>([])
  const people = ref<IdbPerson[]>([])
  const events = ref<IdbEvent[]>([])
  const transport = ref<IdbTransport[]>([])
  const outlines  = ref<IdbOutline[]>([])
  const orgColors = ref<Record<string, string>>({})
  const districtColors = ref<Record<string, string>>({})
  const loading = ref(true)
  const error = ref<string | null>(null)

  function apply(data: {
    locations: IdbLocation[]; stations: IdbStation[]; people: IdbPerson[]
    events?: IdbEvent[]; transport?: IdbTransport[]; outlines?: IdbOutline[]
    orgColors?: Record<string, string>; districtColors?: Record<string, string>
  }) {
    locations.value = data.locations
    stations.value = data.stations
    people.value = data.people
    events.value = data.events ?? []
    transport.value = data.transport ?? []
    outlines.value  = data.outlines ?? []
    orgColors.value = data.orgColors ?? {}
    districtColors.value = data.districtColors ?? {}
    appliedAt = Date.now()
  }

  // When the lists on screen were last set. A view kept alive does not mount again, so it asks `refreshIfStale` when it is shown.
  let appliedAt = 0

  /** A view that is kept alive calls this when it is shown again: an admin write since the lists were set (a new draft, an edit) means fetching them again. */
  async function refreshIfStale() {
    if (loadedAudience && lastAdminWriteAt() > appliedAt) await init()
  }

  // The audience the lists on screen were fetched for; null until init knows the role.
  let loadedAudience: Audience | null = null

  async function init() {
    try {
      // Wait for the role before reading or writing anything: the list an editor gets holds drafts, and it must
      // never be stored where a visitor reads it.
      await ensureUser()
      const audience = audienceFor(currentRole())
      loadedAudience = audience
      void dropCaches(audience === 'editor' ? OLD_CACHE_KEYS : [...OLD_CACHE_KEYS, cacheKeyFor('editor')])

      const cached = await readCache(audience)
      const indexedAt = cached ? new Date(cached.indexedAt).getTime() : 0

      // Written before the latest admin save: showing it would hide the edit.
      // Fetch first (editors want the change, not the old list); fall back to
      // the old list only if the fetch fails.
      const state = cached ? cacheState(indexedAt, Date.now(), currentRole()) : 'blocked'

      if (cached && state !== 'blocked') {
        console.log(`[cache] hit — ${cached.locations.length} locations, indexed ${cached.indexedAt}`)
        apply(cached)
        loading.value = false
        if (state === 'revalidate') void backgroundSync(audience)
      } else {
        console.log(cached ? '[cache] stale after a save — fetching from Neo4j' : '[cache] miss — fetching from Neo4j')
        try {
          const fresh = await fetchFromNeo4j(audience)
          console.log(`[cache] fetched ${fresh.locations.length} locations`)

          // The role may have changed while the lists came: then they are for someone else, and the watcher below fetches again.
          if (audienceFor(currentRole()) !== audience) return

          // Set data first — visible immediately even if IDB write fails
          apply(fresh)
          loading.value = false

          writeCache(audience, fresh).catch(e => console.error('[IDB] writeCache failed:', e))
        } catch (e) {
          if (!cached) throw e
          console.error('[cache] refresh failed, showing the older list:', e)
          apply(cached)
          loading.value = false
        }
      }
    } catch (e) {
      console.error('[cache] init failed:', e)
      error.value = e instanceof Error ? e.message : String(e)
      loading.value = false
    }
  }

  let syncing = false

  async function backgroundSync(audience: Audience) {
    if (syncing) return
    syncing = true
    try {
      console.log('[cache] background sync starting')
      const fresh = await fetchFromNeo4j(audience)
      if (audienceFor(currentRole()) !== audience) return
      apply(fresh)
      writeCache(audience, fresh).catch(e => console.error('[IDB] backgroundSync writeCache failed:', e))
      console.log('[cache] background sync complete')
    } catch (e) {
      console.error('[cache] backgroundSync fetch failed:', e)
    } finally {
      syncing = false
    }
  }

  // Signed in or out while the app is open: the lists on screen are for the other audience. Leaving editor mode
  // already cleared the stored editor list (below); this loads the right one.
  watch(audienceVersion, () => {
    if (loadedAudience !== null && loadedAudience !== audienceFor(currentRole())) {
      // Signed out: what is on screen came with drafts, so it goes before the visitor's lists arrive.
      if (loadedAudience === 'editor') apply({ locations: [], stations: [], people: [] })
      loading.value = true
      void init()
    }
  })

  return { locations, stations, people, events, transport, outlines, orgColors, districtColors, loading, error, init, refreshIfStale }
}
