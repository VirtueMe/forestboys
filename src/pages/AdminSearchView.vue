<template>
  <div class="search-page">
    <header>
      <h1 class="title">Søk i tekstene</h1>
      <p class="lede">
        Søker i navn, titler og beskrivelser, også i utkast. Punktum og mellomrom teller ikke:
        «Avd.D» finner også «Avd D». Treff må begynne først i et ord.
      </p>
    </header>

    <form class="form" role="search" @submit.prevent="submit">
      <input
        v-model="term" class="input" type="search" minlength="2" maxlength="100" required
        placeholder="Søk etter …" aria-label="Søketekst"
      />
      <button class="button primary" type="submit" :disabled="loading || !kinds.length">Søk</button>
    </form>

    <div class="chips" role="group" aria-label="Søk i">
      <button
        v-for="k in KINDS" :key="k.key" type="button" class="chip"
        :class="{ active: kinds.includes(k.key) }" :aria-pressed="kinds.includes(k.key)"
        @click="toggle(k.key)"
      >
        {{ k.label }}<span v-if="hits && kinds.includes(k.key)" class="chip-count">{{ countOf(k.key) }}</span>
      </button>
    </div>

    <p v-if="loading" class="status" role="status">Søker…</p>
    <p v-else-if="error" class="status error" role="alert">{{ error }}</p>
    <p v-else-if="hits && !hits.length" class="status" role="status">Ingen treff.</p>
    <template v-else-if="hits">
      <div class="summary">
        <p class="meta" role="status">{{ hits.length }} treff</p>
        <button type="button" class="button" @click="copy">{{ copyLabel }}</button>
      </div>
      <ul class="list">
        <li v-for="h in hits" :key="h.path" class="row">
          <div class="row-head">
            <RouterLink :to="h.path" class="row-title">{{ h.name }}</RouterLink>
            <span class="row-kind">{{ KIND_LABEL[h.kind] }}</span>
          </div>
          <p class="snippet">{{ h.snippet.before }}<mark>{{ h.snippet.match }}</mark>{{ h.snippet.after }}</p>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'

type Kind = 'person' | 'transport' | 'event' | 'outline'
interface Hit { kind: Kind; slug: string; name: string; path: string; snippet: { before: string; match: string; after: string } }

const KINDS: { key: Kind; label: string }[] = [
  { key: 'person',    label: 'Personer' },
  { key: 'transport', label: 'Transportmidler' },
  { key: 'event',     label: 'Hendelser' },
  { key: 'outline',   label: 'Outlines' },
]
const KIND_LABEL: Record<Kind, string> = { person: 'Person', transport: 'Transportmiddel', event: 'Hendelse', outline: 'Outline' }

const route = useRoute()
const router = useRouter()

const term = ref('')
const kinds = ref<Kind[]>(KINDS.map(k => k.key))
const hits = ref<Hit[] | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const copyLabel = ref('Kopier listen')

const countOf = (k: Kind) => (hits.value ?? []).filter(h => h.kind === k).length

// The search lives in the address, so «back» from a hit shows the same list.
const query = computed(() => ({
  q: String(route.query.q ?? ''),
  kinds: String(route.query.kinds ?? ''),
}))

function submit() {
  const all = kinds.value.length === KINDS.length
  void router.replace({ query: { q: term.value.trim(), ...(all ? {} : { kinds: kinds.value.join(',') }) } })
}

function toggle(k: Kind) {
  kinds.value = kinds.value.includes(k) ? kinds.value.filter(x => x !== k) : [...kinds.value, k]
  if (query.value.q && kinds.value.length) submit()
}

let latest = 0
async function search() {
  const { q, kinds: asked } = query.value
  const call = ++latest
  term.value = q
  kinds.value = asked ? KINDS.map(k => k.key).filter(k => asked.split(',').includes(k)) : KINDS.map(k => k.key)
  hits.value = null
  error.value = null
  copyLabel.value = 'Kopier listen'
  loading.value = q.length > 0
  if (!q) return
  try {
    const res = await authFetch(`/api/admin/search?${new URLSearchParams({ q, ...(asked ? { kinds: asked } : {}) })}`)
    const body = await res.json() as { hits?: Hit[]; error?: string }
    if (call !== latest) return
    if (!res.ok || !body.hits) error.value = body.error ?? `HTTP ${res.status}`
    else hits.value = body.hits
  } catch (e) {
    if (call === latest) error.value = (e as Error).message
  }
  if (call === latest) loading.value = false
}
watch(query, search, { immediate: true })

/** One hit to a line: name, kind and full address, tab-separated, so it pastes into a spreadsheet. */
async function copy() {
  const lines = (hits.value ?? []).map(h => [h.name, KIND_LABEL[h.kind], location.origin + h.path].join('\t'))
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    copyLabel.value = 'Kopiert'
  } catch {
    copyLabel.value = 'Kunne ikke kopiere'
  }
}
</script>

<style scoped>
.search-page {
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

.title { font-size: 24px; font-weight: 700; color: var(--focus); margin: 0 0 6px; }
.lede  { margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: var(--ink-soft); max-width: 60ch; }

.form  { display: flex; gap: 8px; margin-bottom: 10px; }
.input {
  flex: 1;
  min-width: 0;
  font: inherit;
  font-size: 16px;
  padding: 8px 12px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
}

.button, .chip {
  font: inherit;
  font-size: 13px;
  padding: 6px 12px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  cursor: pointer;
}
.button { border-radius: 6px; }
.button.primary, .chip.active { color: var(--paper-raised); background: var(--focus); border-color: var(--focus); }
.button:disabled { opacity: 0.6; cursor: default; }
.input:focus-visible, .button:focus-visible, .chip:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.chip  { border-radius: 16px; }
.chip-count { margin-left: 6px; opacity: 0.7; }

.status { padding: 24px; font-size: 13px; color: var(--muted); text-align: center; }
.error  { color: var(--faded-red); }

.summary { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.meta {
  font-size: 11px;
  color: var(--muted);
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-weight: 700;
}

.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.row {
  padding: 12px 14px;
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
}
.row-head  { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.row-title { font-size: 14px; font-weight: 600; color: var(--ink); text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 3px; }
.row-title:hover { color: var(--focus); text-decoration-color: var(--focus); }
.row-kind  { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.snippet   { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--ink-soft); overflow-wrap: anywhere; }
.snippet mark { background: none; color: var(--ink); font-weight: 700; }

@media (max-width: 600px) {
  .search-page { padding: 16px; }
}
</style>
