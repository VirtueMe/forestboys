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
      <button class="button primary" type="submit" :disabled="loading || (!target && !kinds.length)">Søk</button>
    </form>

    <div class="link-bar">
      <label class="field">
        Koble til outline
        <select :value="target" class="select" @change="setTarget(($event.target as HTMLSelectElement).value)">
          <option value="">Ingen</option>
          <option v-for="o in outlines" :key="o.slug" :value="o.slug">{{ o.name }}</option>
        </select>
      </label>
      <label v-if="target" class="check">
        <input type="checkbox" :checked="onlyUnlinked" @change="setOnlyUnlinked(($event.target as HTMLInputElement).checked)" />
        Vis bare ukoblede
      </label>
    </div>
    <p v-if="target" class="note">
      Listen viser bare personer. «Koblet» betyr at outlinen allerede omtaler personen.
      <template v-if="syncRemoves">
        Denne outlinen kommer fra Sanity: nattsynken fjerner koblinger til personer fra Sanity som ikke står på listen der.
      </template>
    </p>
    <p v-if="linkError" class="status error" role="alert">{{ linkError }}</p>
    <div v-if="target && targetError" class="status error" role="alert">
      Kunne ikke hente koblingene: {{ targetError }}
      <button type="button" class="button" @click="loadTarget">Prøv igjen</button>
    </div>

    <div v-if="!target" class="chips" role="group" aria-label="Søk i">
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
    <p v-else-if="hits && target && !linked && !targetError" class="status" role="status">Henter koblingene…</p>
    <template v-else-if="hits && (!target || linked)">
      <div class="summary">
        <p class="meta" role="status">
          {{ shown.length }} treff<template v-if="target"> · {{ hits.length - unlinked.length }} koblet</template>
        </p>
        <button type="button" class="button" @click="copy">{{ copyLabel }}</button>
      </div>
      <div v-if="target" class="actions">
        <label class="check">
          <input type="checkbox" :checked="allPicked" :disabled="!unlinked.length" @change="pickAll(!allPicked)" />
          Velg alle ({{ unlinked.length }})
        </label>
        <button type="button" class="button primary" :disabled="!picked.size || saving" @click="link">
          {{ saving ? 'Kobler…' : `Koble ${picked.size} ${picked.size === 1 ? 'person' : 'personer'}` }}
        </button>
      </div>
      <p v-if="done" class="done" role="status">{{ done }} <RouterLink :to="`/outlines/${target}`">Åpne outlinen</RouterLink></p>
      <ul class="list">
        <li v-for="h in shown" :key="h.path" class="row">
          <div class="row-head">
            <template v-if="target">
              <span v-if="linked?.has(h.slug)" class="row-kind">Koblet</span>
              <input v-else type="checkbox" :checked="picked.has(h.slug)" :aria-label="`Velg ${h.name}`" @change="pick(h.slug)" />
            </template>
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
import type { LinkChange } from '../utils/relationChanges.ts'
import { authFetch } from '@/composables/useAuth.ts'
import { readQuery } from '@/composables/useNeo4j.ts'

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

// The search and the outline to link to live in the address, so «back» from a hit shows the same list.
const target = computed(() => String(route.query.til ?? ''))
const onlyUnlinked = computed(() => route.query.ukoblede === '1')
// With an outline chosen only people are searched: an outline can mention nothing else.
const query = computed(() => JSON.stringify({
  q: String(route.query.q ?? ''),
  kinds: target.value ? 'person' : String(route.query.kinds ?? ''),
}))

function go(change: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...change } })
}

function submit() {
  const all = kinds.value.length === KINDS.length
  // With an outline chosen the kinds are not on the page: what was ticked before is kept for later.
  go({ q: term.value.trim(), ...(target.value ? {} : { kinds: all ? undefined : kinds.value.join(',') }) })
}

const setTarget = (slug: string) => go({ til: slug || undefined, ukoblede: slug && onlyUnlinked.value ? '1' : undefined })
const setOnlyUnlinked = (on: boolean) => go({ ukoblede: on ? '1' : undefined })

function toggle(k: Kind) {
  kinds.value = kinds.value.includes(k) ? kinds.value.filter(x => x !== k) : [...kinds.value, k]
  if (route.query.q && kinds.value.length) submit()
}

// The box and the chips follow the address only when their own part of it changes: choosing an outline must not
// erase what is typed and not yet searched.
watch(() => String(route.query.q ?? ''), (q) => { term.value = q }, { immediate: true })
watch(() => String(route.query.kinds ?? ''), (stored) => {
  kinds.value = stored ? KINDS.map(k => k.key).filter(k => stored.split(',').includes(k)) : KINDS.map(k => k.key)
}, { immediate: true })

let latest = 0
async function search() {
  const { q, kinds: asked } = JSON.parse(query.value) as { q: string; kinds: string }
  const call = ++latest
  picked.value = new Set()
  done.value = ''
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
// The outlines to choose from, and who the chosen one mentions already (null until that is known).
const outlines = ref<{ slug: string; name: string }[]>([])
const linked = ref<Set<string> | null>(null)
const syncRemoves = ref(false)
const targetError = ref('')
const picked = ref(new Set<string>())
const saving = ref(false)
const done = ref('')
const linkError = ref('')

const unlinked = computed(() => (hits.value ?? []).filter(h => !linked.value?.has(h.slug)))
const shown = computed(() => target.value && onlyUnlinked.value ? unlinked.value : hits.value ?? [])
const allPicked = computed(() => unlinked.value.length > 0 && unlinked.value.every(h => picked.value.has(h.slug)))

function pick(slug: string) {
  const next = new Set(picked.value)
  if (!next.delete(slug)) next.add(slug)
  picked.value = next
}
const pickAll = (on: boolean) => { picked.value = new Set(on ? unlinked.value.map(h => h.slug) : []) }

/** The people put on or taken off the outline and not published yet (#628). */
async function waitingPeople(slug: string): Promise<LinkChange[]> {
  const res = await authFetch(`/api/admin/outline/${encodeURIComponent(slug)}/working`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return ((await res.json() as { links?: LinkChange[] }).links ?? []).filter(l => l.list === 'people')
}

async function loadTarget() {
  const slug = target.value
  linked.value = null
  syncRemoves.value = false
  targetError.value = ''
  linkError.value = ''
  done.value = ''
  picked.value = new Set()
  if (!slug) return
  try {
    const [mentions, outline, waiting] = await Promise.all([
      readQuery<{ targetSlug: string }>('relation.outlineMentions', { slug }),
      readQuery<{ sanityRev: string | null }>('outline.bySlug', { slug }),
      waitingPeople(slug),
    ])
    if (slug !== target.value) return
    const have = new Set(mentions.map(m => m.targetSlug))
    for (const l of waiting) if (l.action === 'remove') have.delete(l.targetSlug); else have.add(l.targetSlug)
    linked.value = have
    syncRemoves.value = !!outline[0]?.sanityRev
  } catch (e) {
    if (slug === target.value) targetError.value = (e as Error).message
  }
}

async function link() {
  const slug = target.value
  const add = [...picked.value]
  // Taken before the save: with «Vis bare ukoblede» the rows leave the list when they are linked.
  const names = (hits.value ?? []).filter(h => picked.value.has(h.slug)).map(h => h.name)
  const outline = outlines.value.find(o => o.slug === slug)?.name ?? slug
  saving.value = true
  linkError.value = ''
  done.value = ''
  try {
    const res = await authFetch(`/api/admin/outline/${encodeURIComponent(slug)}/people`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ add }),
    })
    const body = await res.json() as { added?: number; error?: string }
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    if (slug !== target.value) return
    linked.value = new Set([...(linked.value ?? []), ...add])
    picked.value = new Set()
    const who = names.length <= 3 ? names.join(', ') : `${names.length} personer`
    done.value = `Lagret: ${who} er koblet til «${outline}». Publiser outlinen for at koblingen skal vises.`
  } catch (e) {
    // Named: the admin may have chosen another outline while this was saving.
    linkError.value = `Kunne ikke koble til «${outline}»: ${(e as Error).message}`
  } finally {
    saving.value = false
  }
}

watch(query, search, { immediate: true })
watch(target, loadTarget, { immediate: true })
void readQuery<{ slug: string; name: string }>('registre.outlines')
  .then(rows => { outlines.value = rows })
  .catch((e: Error) => { linkError.value = e.message })

/** One hit to a line: name, kind and full address, tab-separated, so it pastes into a spreadsheet. */
async function copy() {
  const lines = shown.value.map(h => [h.name, KIND_LABEL[h.kind], location.origin + h.path].join('\t'))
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

.link-bar, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 10px; }
.field  { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--ink-soft); min-width: 0; }
.select {
  font: inherit;
  font-size: 13px;
  max-width: 100%;
  padding: 6px 10px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
}
.check { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ink); cursor: pointer; }
.note  { margin: 0 0 10px; font-size: 13px; line-height: 1.5; color: var(--ink-soft); }
.done  {
  margin: 0 0 10px;
  padding: 10px 14px;
  font-size: 14px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--focus);
  border-radius: 6px;
}
.done a { color: var(--focus); }
.select:focus-visible, .check input:focus-visible, .row input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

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
