<template>
  <div class="registre-page">
    <!-- Filters -->
    <div class="filters">
      <input
        v-model="query"
        class="search-input"
        type="search"
        placeholder="Søk i registre…"
        autocomplete="off"
        spellcheck="false"
      />
      <CustomSelect
        :model-value="selectedTypes"
        :options="TYPE_OPTIONS"
        :color-map="TYPE_COLORS"
        placeholder="Alle typer"
        :multiple="true"
        @update:model-value="selectedTypes = ($event as string[])"
      />
      <DraftFilter changes class="draft-row" />
      <RegistreCreateButton v-if="isAdmin" class="create-row" />
    </div>

    <!-- List -->
    <div
      ref="containerRef"
      class="scroll-container"
      @scroll="scrollTop = ($event.target as HTMLElement).scrollTop"
    >
      <div v-if="loading" class="status">Laster registre…</div>

      <div v-else-if="filtered.length === 0" class="status">
        <span v-if="query || selectedTypes.length < TYPE_OPTIONS.length || drafts.narrowing.value">Ingen treff.</span>
        <span v-else>Ingen oppføringer funnet.</span>
      </div>

      <div v-else :style="{ height: totalHeight + 'px', position: 'relative' }">
        <div :style="{ transform: `translateY(${offsetY}px)` }">
          <RouterLink
            v-for="item in visibleItems"
            :key="`${item.type}-${item.slug}`"
            :to="item.route"
            class="entry-row"
          >
            <!-- Thumbnail -->
            <div :class="['entry-thumb', item.type === 'person' ? 'entry-thumb--circle' : '']">
              <img
                v-if="item.thumbnailUrl"
                :src="`${item.thumbnailUrl.replace(/\?.*$/, '')}?w=80&h=80&fit=crop&auto=format`"
                :alt="item.name"
                loading="lazy"
              />
              <span v-else-if="item.type === 'person'" class="entry-thumb-initials">{{ initials(item.name) }}</span>
            </div>

            <span class="entry-type" :style="{ background: TYPE_COLORS[item.label] }">{{ item.label.slice(0, 1) }}</span>
            <span class="entry-name">
              {{ item.name }}
              <DraftBadge v-if="item.state === 'draft'" />
              <ChangedBadge v-if="item.changed" />
              <span v-if="aliasFor(item)" class="entry-alias">· {{ aliasFor(item) }}</span>
            </span>
          </RouterLink>
        </div>
      </div>
    </div>

    <!-- Count bar -->
    <div class="count-bar">
      <span v-if="query || selectedTypes.length < TYPE_OPTIONS.length || drafts.narrowing.value">
        Viser {{ fmt(filtered.length) }} av {{ fmt(allEntries.length) }} oppføringer
      </span>
      <span v-else>{{ fmt(allEntries.length) }} oppføringer</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import { readQuery } from '../composables/useNeo4j.ts'
import { useAuth } from '../composables/useAuth.ts'
import { lastAdminWriteAt } from '../composables/cacheFreshness.ts'
import CustomSelect from '../components/CustomSelect.vue'
import type { EntityState } from '../types/idb.ts'
import DraftBadge from '../components/DraftBadge.vue'
import ChangedBadge from '../components/ChangedBadge.vue'
import DraftFilter from '../components/DraftFilter.vue'
import { useDraftFilter } from '../composables/useDraftFilter.ts'
import RegistreCreateButton from '../components/registre/RegistreCreateButton.vue'

const { user } = useAuth()
const drafts = useDraftFilter({ changes: true })
const isAdmin = computed(() => user.value?.role === 'admin')

// Registre runs entirely on Neo4j — no Sanity, no useLocationCache.
// Each category gets its own small query; "Informasjon" unions the
// four outline-descended types (Article / Operation / EquipmentType / Source).

interface NeoRow { name: string; slug: string; color?: string | null; entityType?: string; aliases?: string[] | null; state?: EntityState; changed?: boolean }

const neoOrgs         = ref<NeoRow[]>([])
const neoUnits        = ref<NeoRow[]>([])
const neoStations     = ref<NeoRow[]>([])
const neoLocations    = ref<NeoRow[]>([])
const neoPeople       = ref<NeoRow[]>([])
const neoTransport    = ref<NeoRow[]>([])
const neoInformasjon  = ref<NeoRow[]>([])
const loading         = ref(true)

// When the lists were read. The page is kept alive, so an admin write since then (a new draft, an edit) is read again when it is shown.
let loadedAt = 0

async function load() {
  try {
    loadedAt = Date.now()
    const [orgs, units, stations, locations, people, transport, articles, operations, equipment, sources, outlines] = await Promise.all([
      // Top-level Organizations only (sub-orgs surfaced via PART_OF* on demand).
      readQuery<NeoRow>('registre.organizations'),
      readQuery<NeoRow>('registre.units'),
      readQuery<NeoRow>('registre.stations'),
      readQuery<NeoRow>('registre.locations'),
      readQuery<NeoRow>('registre.people'),
      readQuery<NeoRow>('registre.transport'),
      readQuery<NeoRow>('registre.articles'),
      readQuery<NeoRow>('registre.operations'),
      readQuery<NeoRow>('registre.equipment'),
      readQuery<NeoRow>('registre.sources'),
      readQuery<NeoRow>('registre.outlines'),
    ])
    neoOrgs.value         = orgs
    neoUnits.value        = units
    neoStations.value     = stations
    neoLocations.value    = locations
    neoPeople.value       = people
    neoTransport.value    = transport
    neoInformasjon.value  = [
      ...articles.map(x => ({ ...x, entityType: 'article' })),
      ...operations.map(x => ({ ...x, entityType: 'operation' })),
      ...equipment.map(x => ({ ...x, entityType: 'equipment' })),
      ...sources.map(x => ({ ...x, entityType: 'source' })),
      ...outlines.map(x => ({ ...x, entityType: 'outline' })),
    ]
  } catch (err) {
    console.error('Registre: Neo4j fetch failed', err)
  } finally {
    loading.value = false
  }
}

onActivated(() => { if (loadedAt && lastAdminWriteAt() > loadedAt) void load() })

onMounted(async () => {
  await load()
  if (containerRef.value) {
    ro = new ResizeObserver(entries => {
      containerHeight.value = entries[0].contentRect.height
    })
    ro.observe(containerRef.value)
  }
})

// ── Type config ───────────────────────────────────────────────
const TYPE_OPTIONS = ['Organisasjon', 'Avdeling', 'Stasjon', 'Sted', 'Person', 'Fremkomstmiddel', 'Informasjon']

const TYPE_COLORS: Record<string, string> = {
  Organisasjon:    'var(--color-orange, #e38924)',
  Avdeling:        'var(--color-teal, #047485)',
  Stasjon:         'var(--focus)',
  Sted:            'var(--ink-soft)',
  Person:          'var(--moss)',
  Fremkomstmiddel: 'var(--faded-red)',
  Informasjon:     'var(--muted)',
}

const TYPE_KEY: Record<string, string> = {
  Organisasjon:    'organization',
  Avdeling:        'district',
  Stasjon:         'station',
  Sted:            'location',
  Person:          'person',
  Fremkomstmiddel: 'transport',
  Informasjon:     'outline',
}

// ── Filters ───────────────────────────────────────────────────
const query         = ref('')
const selectedTypes = ref<string[]>([...TYPE_OPTIONS])

watch([query, selectedTypes], () => {
  scrollTop.value = 0
  if (containerRef.value) containerRef.value.scrollTop = 0
})

// ── Combined + sorted entries ─────────────────────────────────
interface Entry {
  type:         string
  label:        string
  name:         string
  slug:         string
  route:        string
  thumbnailUrl?: string
  /** `draft` in an editor's list (#373). */
  state?:       EntityState
  changed?:     boolean
  /** Other names (stations): the entry also matches a search on these. */
  aliases?:     string[]
}

function informasjonRoute(e: NeoRow): string {
  // Entity-specific detail routes (may not all be built yet — fine for now).
  switch (e.entityType) {
    case 'article':   return `/article/${e.slug}`
    case 'operation': return `/events/${e.slug}`
    case 'equipment': return `/equipment/${e.slug}`
    case 'source':    return `/source/${e.slug}`
    default:          return `/outlines/${e.slug}`
  }
}

const allEntries = computed<Entry[]>(() => {
  const entries: Entry[] = [
    ...neoOrgs.value.map(o => ({
      type: 'organization', label: 'Organisasjon',
      name: o.name, slug: o.slug, state: o.state, route: `/organization/${o.slug}`,
    })),
    ...neoUnits.value.map(u => ({
      type: 'district', label: 'Avdeling',
      name: u.name, slug: u.slug, state: u.state, changed: u.changed, route: `/district/${u.slug}`,
    })),
    ...neoStations.value.map(s => ({
      type: 'station', label: 'Stasjon',
      name: s.name, slug: s.slug, state: s.state, route: `/station/${s.slug}`,
      aliases: s.aliases ?? undefined,
    })),
    ...neoLocations.value.map(l => ({
      type: 'location', label: 'Sted',
      name: l.name, slug: l.slug, state: l.state, route: `/location/${l.slug}`,
    })),
    ...neoPeople.value.map(p => ({
      type: 'person', label: 'Person',
      name: p.name, slug: p.slug, state: p.state, changed: p.changed, route: `/person/${p.slug}`,
    })),
    ...neoTransport.value.map(t => ({
      type: 'transport', label: 'Fremkomstmiddel',
      name: t.name, slug: t.slug, state: t.state, route: `/transport/${t.slug}`,
    })),
    ...neoInformasjon.value.map(i => ({
      type: 'outline', label: 'Informasjon',
      name: i.name, slug: i.slug, state: i.state, route: informasjonRoute(i),
    })),
  ]
  return entries.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'nb'))
})

/** Every token starts a word of `candidate`. */
function matchesTokens(candidate: string, tokens: string[]): boolean {
  const words = candidate.toLowerCase().split(/\s+/).filter(Boolean)
  return tokens.every(t => words.some(w => w.startsWith(t)))
}

/** The other name a hit matched on, shown next to it — null when the name itself matched. */
function aliasFor(e: Entry): string | null {
  if (!e.aliases?.length || query.value.length < 2) return null
  const tokens = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (matchesTokens(e.name, tokens)) return null
  return e.aliases.find(a => matchesTokens(a, tokens)) ?? null
}

const filtered = computed<Entry[]>(() => {
  const activeKeys = new Set(selectedTypes.value.map(t => TYPE_KEY[t]))
  let r = drafts.apply(allEntries.value.filter(e => activeKeys.has(e.type)))
  if (query.value.length >= 2) {
    const tokens = query.value.toLowerCase().split(/\s+/).filter(Boolean)
    r = r.filter(e => [e.name, ...(e.aliases ?? [])].some(c => matchesTokens(c, tokens)))
  }
  return r
})

// ── Virtual scroll ────────────────────────────────────────────
const ITEM_HEIGHT = 64
const BUFFER      = 8
const scrollTop       = ref(0)
const containerHeight = ref(0)
const containerRef    = ref<HTMLElement | null>(null)
let ro: ResizeObserver | null = null

const visibleRange = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / ITEM_HEIGHT) - BUFFER)
  const end   = Math.min(
    filtered.value.length,
    Math.ceil((scrollTop.value + containerHeight.value) / ITEM_HEIGHT) + BUFFER,
  )
  return { start, end }
})

const visibleItems = computed(() => filtered.value.slice(visibleRange.value.start, visibleRange.value.end))
const totalHeight  = computed(() => filtered.value.length * ITEM_HEIGHT)
const offsetY      = computed(() => visibleRange.value.start * ITEM_HEIGHT)

onUnmounted(() => ro?.disconnect())

function initials(name: string): string {
  return name.split(' ').slice(0, 2).map(w => w[0] ?? '').join('').toUpperCase()
}

function fmt(n: number): string {
  return n.toLocaleString('nb-NO')
}
</script>

<style scoped>
.registre-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--paper);
}

.registre-page > * {
  width: 100%;
  max-width: 1320px;
}

/* ── Filters ─────────────────────────────────────────────────── */
.filters {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: var(--paper-raised);
  border-bottom: 1px solid var(--rule);
}

.create-row { align-self: stretch; }
.create-row :deep(.create-btn) { width: 100%; }

.search-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: 6px;
  font-size: 13px;
  color: var(--ink);
  outline: none;
  box-sizing: border-box;
  -webkit-appearance: none;
}
.search-input::placeholder { color: var(--muted); }
.search-input:focus { border-color: var(--focus); }

/* ── Scroll container ───────────────────────────────────────── */
.scroll-container {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--paper-raised);
}

/* ── Status ─────────────────────────────────────────────────── */
.status {
  padding: 32px 20px;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
}

/* ── Entry row ──────────────────────────────────────────────── */
.entry-row {
  display: flex;
  align-items: center;
  height: 64px;
  padding: 0 14px;
  gap: 12px;
  text-decoration: none;
  color: var(--ink);
  border-bottom: 1px solid var(--rule);
  box-sizing: border-box;
  transition: background 0.1s;
}
.entry-row:hover { background: var(--paper); }
.entry-row:hover .entry-name { text-decoration: underline; }

/* ── Thumbnail ──────────────────────────────────────────────── */
.entry-thumb {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 3px;
  overflow: hidden;
  background: var(--rule);
}

.entry-thumb--circle {
  border-radius: 50%;
}

.entry-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.entry-thumb-initials {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--focus);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.entry-type {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  white-space: nowrap;
  color: #fff;
  text-transform: uppercase;
}

.entry-alias { font-weight: 400; color: var(--muted); }
.entry-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Count bar ──────────────────────────────────────────────── */
.count-bar {
  flex-shrink: 0;
  padding: 6px 14px;
  background: var(--paper-raised);
  border-top: 1px solid var(--rule);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--muted);
}
</style>
