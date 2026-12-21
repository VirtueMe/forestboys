<template>
  <div class="activity">
    <header class="header">
      <h1 class="title">Aktivitet</h1>
      <p class="lede">
        Hvor mange sider som er opprettet, endret og slettet i redigeringen og gjennom godkjente forslag, regnet etter norsk dato.
        Loggen begynte den dagen den ble tatt i bruk. Synkroniseringen fra Sanity er ikke med.
      </p>
    </header>

    <nav class="period" aria-label="Periode">
      <div class="period-steps">
        <button type="button" class="btn" :disabled="!data" @click="shift(-1)">‹ Tidligere</button>
        <span class="period-label" aria-live="polite">{{ periodLabel }}</span>
        <button type="button" class="btn" :disabled="!data || atLatest" @click="shift(1)">Senere ›</button>
      </div>
      <div class="chips" role="group" aria-label="Velg periode">
        <button type="button" class="chip" :class="{ active: isYesterday }" :aria-pressed="isYesterday" @click="presetYesterday">I går</button>
        <button type="button" class="chip" :class="{ active: isWeek }" :aria-pressed="isWeek" :disabled="!data" @click="presetWeek">Siste 7 dager</button>
      </div>
    </nav>

    <div class="filters" role="group" aria-label="Filtre">
      <label class="filter">
        <span class="filter-label">Type</span>
        <select class="select" :value="filters.kind" @change="setFilter('kind', $event)">
          <option value="">Alle typer</option>
          <option v-for="k in facetKinds" :key="k" :value="k">{{ kindLabel(k) }}</option>
        </select>
      </label>
      <label class="filter">
        <span class="filter-label">Handling</span>
        <select class="select" :value="filters.action" @change="setFilter('action', $event)">
          <option value="">Alle</option>
          <option v-for="a in ACTIONS" :key="a" :value="a">{{ ACTION_LABEL[a] }}</option>
        </select>
      </label>
      <label class="filter">
        <span class="filter-label">Hvem</span>
        <select class="select" :value="filters.actor" @change="setFilter('actor', $event)">
          <option value="">Alle</option>
          <option v-for="a in facetActors" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
      </label>
      <label class="filter">
        <span class="filter-label">Kanal</span>
        <select class="select" :value="filters.via" @change="setFilter('via', $event)">
          <option value="">Alle</option>
          <option v-for="v in facetVias" :key="v" :value="v">{{ viaLabel(v) }}</option>
        </select>
      </label>
      <button v-if="anyFilter" type="button" class="btn" @click="clearFilters">Fjern filtre</button>
    </div>

    <div v-if="loading && !data" class="status">Henter aktiviteten…</div>
    <div v-else-if="error" class="status error" role="alert">{{ error }}</div>
    <template v-else-if="data">
      <p v-if="data.truncated" class="notice" role="status">
        Det er flere enn {{ data.limits.maxRows }} endringer med dette valget. Tallene bygger på de {{ data.limits.maxRows }} nyeste; velg en kortere periode eller et filter.
      </p>

      <section aria-labelledby="counts-h">
        <h2 id="counts-h" class="section-title">Tall</h2>
        <div class="table-wrap">
          <table class="counts">
            <caption class="sr-only">
              Antall endringer per {{ by === 'kind' ? 'type' : 'dag' }}. Tallet under er antall sider, når det er færre enn endringene.
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ by === 'kind' ? 'Type' : 'Dag' }}</th>
                <th v-for="a in ACTIONS" :key="a" scope="col" class="num">{{ ACTION_LABEL[a] }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in tableRows" :key="row.key">
                <th scope="row">
                  <button type="button" class="link" @click="drill(row.open, null)">{{ row.label }}</button>
                </th>
                <td v-for="a in ACTIONS" :key="a" class="num">
                  <button v-if="row.tally[a].changes" type="button" class="count" :aria-label="countLabel(row.label, a, row.tally[a])" @click="drill(row.open, a)">
                    <span class="count-n">{{ row.tally[a].changes }}</span>
                    <span v-if="row.tally[a].entities !== row.tally[a].changes" class="count-sub">{{ pages(row.tally[a].entities) }}</span>
                  </button>
                  <span v-else class="zero">0</span>
                </td>
              </tr>
              <tr v-if="!tableRows.length">
                <td :colspan="ACTIONS.length + 1" class="empty">Ingen endringer i denne perioden.</td>
              </tr>
            </tbody>
            <tfoot v-if="tableRows.length">
              <tr>
                <th scope="row">Sum</th>
                <td v-for="a in ACTIONS" :key="a" class="num">
                  <button v-if="data.summary.total[a].changes" type="button" class="count" :aria-label="countLabel('Alle', a, data.summary.total[a])" @click="drill(sumOpen, a)">
                    <span class="count-n">{{ data.summary.total[a].changes }}</span>
                    <span v-if="data.summary.total[a].entities !== data.summary.total[a].changes" class="count-sub">{{ pages(data.summary.total[a].entities) }}</span>
                  </button>
                  <span v-else class="zero">0</span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section aria-labelledby="list-h">
        <h2 id="list-h" class="section-title">Sidene bak tallene</h2>
        <p v-if="!data.entities.length" class="status">Ingen endringer med dette valget.</p>
        <ul v-else class="list">
          <li v-for="e in data.entities" :key="`${e.at}:${e.entityId}:${e.action}`" class="row">
            <div class="row-head">
              <RouterLink v-if="pathOf(e)" :to="pathOf(e)!" class="row-title">{{ e.title ?? e.entityId }}</RouterLink>
              <span v-else class="row-title">{{ e.title ?? e.entityId }}</span>
              <span class="row-kind">{{ kindLabel(e.kind) }}</span>
              <span class="badge" :class="{ 'badge-deleted': e.action === 'deleted' }">{{ ACTION_LABEL[e.action] }}</span>
            </div>
            <div class="row-meta">
              <span>{{ when(e.at) }}</span>
              <span>{{ e.actorName || e.actor }}</span>
              <span>{{ viaLabel(e.via) }}</span>
              <code v-if="e.gone && e.title" class="row-id">{{ e.entityId }}</code>
              <span v-if="e.gone && e.action !== 'deleted'">finnes ikke lenger på denne adressen</span>
            </div>
            <div v-if="e.summary?.length" class="row-summary">{{ e.summary.join(', ') }}</div>
          </li>
        </ul>
        <p v-if="data.listTruncated" class="notice" role="status">Viser de {{ data.limits.listMax }} nyeste. Velg et filter eller en kortere periode for å se resten.</p>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'
import { addDays } from '@/utils/days.ts'
import { KIND_ROUTES } from '@/utils/slugResolver.ts'

type Action = 'created' | 'edited' | 'deleted'
interface Count { changes: number; entities: number }
type Tally = Record<Action, Count>

interface EntityRow {
  at: string; entityId: string; kind: string; action: Action; actor: string; actorName?: string | null
  via: string; summary?: string[]; slug: string; title: string | null; gone: boolean
}
interface Activity {
  from: string; latest: string; days: string[]
  summary: { byKind: { kind: string; tally: Tally }[]; byDay: { day: string; tally: Tally }[]; total: Tally }
  facets: { kinds: string[]; actors: { id: string; name: string }[]; vias: string[] }
  limits: { maxRows: number; listMax: number }
  entities: EntityRow[]; truncated: boolean; listTruncated: boolean
}

/** Where a page is shown. The units are at `/district/`; that is the router's, and not (yet) in the map the link check and the renames use. */
const ROUTES: Record<string, string> = { ...KIND_ROUTES, Unit: '/district/' }
const pathOf = (e: EntityRow): string | null => (!e.gone && ROUTES[e.kind] ? ROUTES[e.kind] + encodeURIComponent(e.slug) : null)

const ACTIONS: Action[] = ['created', 'edited', 'deleted']
const ACTION_LABEL: Record<Action, string> = { created: 'Opprettet', edited: 'Endret', deleted: 'Slettet' }

const KIND_LABEL: Record<string, string> = {
  Person: 'Person', Operation: 'Operasjon', Incident: 'Hendelse', Unit: 'Avdeling', Organization: 'Organisasjon',
  Station: 'Stasjon', Transport: 'Fremkomstmiddel', Location: 'Sted', EquipmentType: 'Utstyr', Outline: 'Oversikt',
}
const kindLabel = (k: string) => KIND_LABEL[k] ?? k
const viaLabel = (v: string) => (v === 'editor' ? 'Redigering' : v === 'bundle' ? 'Forslag' : v)
const pages = (n: number) => `${n} ${n === 1 ? 'side' : 'sider'}`

const route = useRoute()
const router = useRouter()

const q = (k: string): string => {
  const v = route.query[k]
  return typeof v === 'string' ? v : ''
}
const days    = computed(() => Number(q('days')) || 1)
const filters = computed(() => ({ kind: q('kind'), action: q('action'), actor: q('actor'), via: q('via') }))
const anyFilter = computed(() => Object.values(filters.value).some(Boolean))
/** What the table counts per row: one row per type for a day, one per day for a week, unless the address says otherwise. */
const by = computed<'kind' | 'day'>(() => (q('by') === 'kind' || q('by') === 'day' ? (q('by') as 'kind' | 'day') : days.value > 1 ? 'day' : 'kind'))

const data    = ref<Activity | null>(null)
const loading = ref(true)
const error   = ref<string | null>(null)
let request = 0

async function load() {
  const mine = ++request
  loading.value = true
  const params = new URLSearchParams()
  for (const k of ['from', 'days', 'kind', 'action', 'actor', 'via']) if (q(k)) params.set(k, q(k))
  try {
    const res = await authFetch(`/api/admin/activity?${params}`)
    const body = await res.json() as Activity & { error?: string }
    if (mine !== request) return
    if (res.status === 400) { error.value = 'Adressen ber om en periode eller et filter som ikke finnes. En periode må slutte i går eller tidligere.'; return }
    if (!res.ok) { error.value = body.error ?? `HTTP ${res.status}`; return }
    error.value = null
    data.value = body
  } catch (e) {
    if (mine === request) error.value = (e as Error).message
  } finally {
    if (mine === request) loading.value = false
  }
}
watch(() => (route.path.startsWith('/admin/quality/activity') ? JSON.stringify(route.query) : null), v => { if (v !== null) void load() }, { immediate: true })

/** Change the address; the watcher above loads what it now names. An empty value removes the key. */
function go(patch: Record<string, string | undefined>, replace = false) {
  const query: Record<string, string> = {}
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v) query[k] = v
  void (replace ? router.replace({ query }) : router.push({ query }))
}

const lastDay  = computed(() => (data.value ? addDays(data.value.from, days.value - 1) : ''))
const atLatest = computed(() => !!data.value && lastDay.value >= data.value.latest)
const isYesterday = computed(() => !q('from') && days.value === 1)
const isWeek      = computed(() => !!data.value && days.value === 7 && lastDay.value === data.value.latest)

/** One period back or forward. Forward stops where the period ends yesterday: a day that is not over is not in the report. */
function shift(dir: -1 | 1) {
  if (!data.value) return
  const to = addDays(data.value.from, dir * days.value)
  go({ from: addDays(to, days.value - 1) > data.value.latest ? addDays(data.value.latest, 1 - days.value) : to })
}
const presetYesterday = () => go({ from: undefined, days: undefined, by: undefined })
const presetWeek = () => data.value && go({ from: addDays(data.value.latest, -6), days: '7', by: 'day' })

function setFilter(key: 'kind' | 'action' | 'actor' | 'via', e: Event) {
  go({ [key]: (e.target as HTMLSelectElement).value || undefined }, true)
}
const clearFilters = () => go({ kind: undefined, action: undefined, actor: undefined, via: undefined })

/** A number or a row name opens what is behind it: the row says where (`open`), the number says which action. */
const drill = (open: Record<string, string | undefined>, action: Action | null) => go({ ...open, action: action ?? undefined })

/** From a single day, the week ending on it; from a longer period, the same days. */
const weekOf = () => (days.value === 1 && data.value ? { from: addDays(data.value.from, -6), days: '7' } : {})

const facetKinds  = computed(() => data.value?.facets.kinds ?? [])
const facetActors = computed(() => data.value?.facets.actors ?? [])
const facetVias   = computed(() => data.value?.facets.vias ?? [])

interface TableRow { key: string; label: string; tally: Tally; open: Record<string, string | undefined> }

const tableRows = computed<TableRow[]>(() => {
  if (!data.value) return []
  const s = data.value.summary
  return by.value === 'kind'
    ? s.byKind.map(r => ({ key: r.kind, label: kindLabel(r.kind), tally: r.tally, open: { kind: r.kind, by: 'day', ...weekOf() } }))
    : s.byDay.map(r => ({ key: r.day, label: dayShort(r.day), tally: r.tally, open: { from: r.day, days: '1', by: 'kind' } }))
})
/** The sum row opens the week per day when the rows are types; per day it only narrows to the action, there is nowhere further to go. */
const sumOpen = computed(() => (by.value === 'kind' ? { by: 'day', ...weekOf() } : {}))

const countLabel = (row: string, a: Action, c: Count) =>
  `${ACTION_LABEL[a]}, ${row}: ${c.changes} ${c.changes === 1 ? 'endring' : 'endringer'}${c.entities !== c.changes ? ` på ${pages(c.entities)}` : ''}`

const long  = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const short = new Intl.DateTimeFormat('nb-NO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const dayLong  = (d: string) => long.format(new Date(`${d}T12:00:00Z`))
const dayShort = (d: string) => short.format(new Date(`${d}T12:00:00Z`))
const periodLabel = computed(() => {
  if (!data.value) return 'Henter…'
  return days.value === 1 ? dayLong(data.value.from) : `${dayLong(data.value.from)} – ${dayLong(lastDay.value)}`
})
const when = (iso: string) => new Date(iso).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Oslo' })
</script>

<style scoped>
.activity {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--paper);
  padding: 24px;
  max-width: 1000px;
  margin: 0 auto;
  width: 100%;
  box-sizing: border-box;
}

.header { margin-bottom: 16px; }
.title  { font-size: 24px; font-weight: 700; color: var(--focus); margin: 0 0 8px; }
.lede   { margin: 0; font-size: 14px; line-height: 1.5; color: var(--ink-soft); max-width: 60ch; }

.section-title { font-size: 16px; font-weight: 700; color: var(--ink); margin: 24px 0 8px; }

.status { padding: 24px; font-size: 13px; color: var(--muted); text-align: center; }
.error  { color: var(--faded-red); }
.notice { margin: 8px 0; font-size: 13px; color: var(--ink-soft); }

.period { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; margin-bottom: 16px; }
.period-steps { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.period-label { font-size: 14px; font-weight: 600; color: var(--ink); }

.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip, .btn {
  font: inherit;
  font-size: 13px;
  min-height: 32px;
  padding: 4px 16px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 16px;
  cursor: pointer;
}
.btn { border-radius: 4px; padding: 4px 8px; }
.chip.active { color: var(--paper-raised); background: var(--focus); border-color: var(--focus); }
.chip:disabled, .btn:disabled { opacity: 0.5; cursor: default; }
.chip:focus-visible, .btn:focus-visible, .select:focus-visible, .count:focus-visible, .link:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

.filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(144px, 1fr)); gap: 8px; align-items: end; margin-bottom: 16px; }
.filter { display: flex; flex-direction: column; gap: 4px; }
.filter-label { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.select {
  font: inherit;
  font-size: 13px;
  min-height: 32px;
  padding: 4px 8px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
}

.table-wrap { overflow-x: auto; background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 4px; }
.counts { width: 100%; border-collapse: collapse; font-size: 13px; }
.counts th, .counts td { padding: 8px 16px; border-bottom: 1px solid var(--rule); text-align: left; vertical-align: top; }
.counts thead th { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.counts tbody tr:last-child th, .counts tbody tr:last-child td { border-bottom: 0; }
.counts tfoot th, .counts tfoot td { border-top: 2px solid var(--rule); border-bottom: 0; font-weight: 700; }
.counts th[scope='row'] { font-weight: 600; color: var(--ink); }
.num { text-align: right !important; font-variant-numeric: tabular-nums; }
.zero { color: var(--muted); }
.empty { text-align: center !important; color: var(--muted); }

.count, .link {
  font: inherit;
  color: var(--ink);
  background: none;
  border: 0;
  padding: 0;
  min-height: 24px;
  cursor: pointer;
}
.link { font-weight: 600; text-align: left; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 4px; }
.count { display: inline-flex; flex-direction: column; align-items: flex-end; min-width: 24px; }
.count-n { font-weight: 700; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 4px; }
.count-sub { font-size: 11px; font-weight: 400; color: var(--muted); }
.count:hover .count-n, .link:hover { color: var(--focus); text-decoration-color: var(--focus); }

.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.row { padding: 8px 16px; background: var(--paper-raised); border: 1px solid var(--rule); border-radius: 4px; }
.row-head { display: flex; align-items: baseline; gap: 8px 16px; flex-wrap: wrap; }
.row-title { font-size: 14px; font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
a.row-title { display: inline-flex; align-items: center; min-height: 32px; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 4px; }
a.row-title:hover { color: var(--focus); text-decoration-color: var(--focus); }
.row-kind { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.badge { font-size: 11px; padding: 0 8px; border: 1px solid var(--rule); border-radius: 8px; color: var(--ink-soft); }
.badge-deleted { font-weight: 700; color: var(--ink); }
.row-meta { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 4px; font-size: 12px; color: var(--muted); }
.row-id { font-size: 12px; padding: 0 4px; background: var(--paper); border-radius: 4px; overflow-wrap: anywhere; }
.row-summary { margin-top: 4px; font-size: 12px; color: var(--ink-soft); overflow-wrap: anywhere; }

.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }

@media (max-width: 600px) {
  .activity { padding: 16px; }
  .counts th, .counts td { padding: 8px; }
}
</style>
