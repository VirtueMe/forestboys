<template>
  <div class="detail-page" :class="pageClass">
    <div v-if="loading" class="status">Laster…</div>
    <div v-else-if="loadError !== null" class="status" role="alert" data-testid="load-error">
      <p class="status-title">Kunne ikke laste siden.</p>
      <p class="status-text">Det kan være nettet eller tjenesten. Prøv igjen om litt.</p>
      <p v-if="isEditor && loadError" class="status-detail">{{ loadError }}</p>
      <button type="button" class="retry" @click="retry">Prøv igjen</button>
    </div>
    <div v-else-if="notFound" class="status" data-testid="not-found">{{ notFoundText ?? 'Ikke funnet.' }}</div>
    <template v-else>
      <div v-if="failedParts?.length" class="notice" role="status" data-testid="failed-parts">
        <span>Dette kunne ikke lastes: {{ failedParts.join(', ') }}.<template v-if="canEdit"> Redigering er slått av til alt er lastet.</template></span>
        <button type="button" class="retry" @click="retry">Prøv igjen</button>
      </div>
      <slot></slot>
    </template>
    <SaveRow v-if="!loading && loadError === null && !notFound" />
  </div>
</template>

<script setup lang="ts">
/**
 * Shell + reactive fetch for entity detail pages (Org, Unit, Person, …).
 *
 * Handles:
 *   - the page-shell layout (overflow-y scroll, flex column, centered max-width)
 *   - the Laster… / kunne-ikke-laste / ikke-funnet status states. «Ikke funnet» is a load that answered with no
 *     entity; a load that threw is «kunne ikke laste», with a retry (#514), and never looks like a missing page
 *   - a notice naming the parts of the page that failed on their own (what `load` returned), with the same retry
 *   - the sticky save row (SaveRow) and the registry the editors report to
 *   - re-fetching on route-param change (keep-alive in App.vue reuses the
 *     component instance across /org/X → /org/Y, so onMounted alone misses it)
 *
 * The caller owns its entity refs and passes in:
 *   :load   — async (slug) => string[] | void — runs the Neo4j fetches, sets refs, and returns the names of the parts
 *             it could not fetch while the entity itself loaded (src/utils/settled.ts); a throw is a load that failed
 *   :reset  — () => void            — clears refs before the next load
 *   :notFound — boolean / computed  — true when the current slug has no match
 *   :pageClass — string             — extra class for page-specific styles
 */
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { useDetailSlug } from '@/composables/useDetailSlug.ts'
import { aliasRedirect } from '@/utils/aliasRedirect.ts'
import { errorText } from '@/utils/settled.ts'
import { provideFailedParts } from '@/composables/useFailedParts.ts'
import { currentRole, mayEdit } from '@/composables/useAuth.ts'
import { mayLeave, provideSaveRegistry } from '@/composables/useSaveRegistry.ts'
import SaveRow from '@/components/SaveRow.vue'

const props = defineProps<{
  load:         (slug: string) => Promise<string[] | void>
  reset:        () => void
  notFound?:    boolean
  notFoundText?: string
  pageClass?:   string
}>()

// The page owns the save row; editors below register with it (#427).
const registry = provideSaveRegistry()
// What failed to load, for the sections and tabs below: they must not say «tom» or let an editor save from it (#514).
// It is what `load` returned, so a page cannot forget to hand it over.
const failedParts = ref<string[]>([])
provideFailedParts(() => failedParts.value)

// Leaving with unsaved sections asks first, naming them. Another entity on the same route (`/person/X` → `/person/Y`)
// is leaving too; the same entity (`:child`, a query) is not. Closing or reloading the tab gets the browser's own prompt.
onBeforeRouteLeave(() => mayLeave(registry))
onBeforeRouteUpdate((to, from) => to.params.slug === from.params.slug || mayLeave(registry))

function warnOnUnload(e: BeforeUnloadEvent) {
  if (!registry.dirtyCount.value) return
  e.preventDefault()
  e.returnValue = ''
}
// A kept-alive page is not unmounted when it is left, so the listener follows activation too.
const listen   = () => window.addEventListener('beforeunload', warnOnUnload)
const unlisten = () => window.removeEventListener('beforeunload', warnOnUnload)
onMounted(listen)
onActivated(listen)
onDeactivated(unlisten)
onBeforeUnmount(unlisten)

const detailSlug = useDetailSlug()
const loading    = ref(false)
/** The text of the error when the load threw; null when it did not. An empty string is still a failure. */
const loadError  = ref<string | null>(null)
/** Who sees the text of the error: anyone who works on the pages. */
const isEditor   = computed(() => { const r = currentRole(); return r === 'editor' || r === 'admin' })
/** Who is told that editing is off: whoever has the edit mode to lose. */
const canEdit    = computed(() => mayEdit())

// A load that is overtaken (the reader went on to another page, or pressed retry) must not write its result: a late failure
// would put «kunne ikke laste» over a page that loaded.
let current = 0

async function run(slug: string) {
  if (!slug) return
  const mine = ++current
  loading.value = true
  loadError.value = null
  failedParts.value = []
  props.reset()
  try {
    const parts = await props.load(slug)
    if (mine === current) failedParts.value = parts ?? []
  } catch (err) {
    console.error('[DetailPage]', err)
    if (mine === current) loadError.value = errorText(err)
  } finally {
    if (mine === current) loading.value = false
  }
}

/** Read the entity again after it has changed on the server, keeping the page up: what fails to load is said as on a first load. */
async function refresh() {
  const mine = ++current
  try {
    const parts = await props.load(detailSlug.value)
    if (mine === current) failedParts.value = parts ?? []
  } catch (err) {
    console.error('[DetailPage]', err)
    if (mine === current) loadError.value = errorText(err)
  }
}
defineExpose({ refresh })

function retry() {
  if (mayLeave(registry)) void run(detailSlug.value)
}

watch(detailSlug, run, { immediate: true })

// A slug that finds nothing may be the old address of a page that was renamed: go to the page (#96).
const route  = useRoute()
const router = useRouter()
// Only for a page that was answered as missing: a load that threw says nothing about whether the page exists.
watch([() => props.notFound, loading, loadError], async ([missing, busy, failed]) => {
  if (!missing || busy || failed !== null) return
  const path = route.path
  try {
    const to = await aliasRedirect(path)
    if (to && route.path === path) void router.replace({ path: to, query: route.query, hash: route.hash })
  } catch (err) { console.error('[DetailPage] alias lookup', err) }
})
</script>

<style scoped>
.detail-page {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--paper);
  display: flex;
  flex-direction: column;
  align-items: center;
}
.detail-page > * {
  width: 100%;
  max-width: var(--content-max-width);
}

.status {
  padding: var(--space-xl) var(--space-lg);
  text-align: center;
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
}
.status p { margin: 0 0 var(--space-sm); }
.status-title { font-weight: 600; color: var(--ink); }
.status-detail { font-family: var(--font-mono); font-size: var(--size-caps); overflow-wrap: anywhere; }

.notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm) var(--space-md);
  margin: var(--space-md) 0;
  padding: var(--space-sm) var(--space-md);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink-soft);
}

.retry {
  font: inherit;
  min-height: 32px;
  padding: var(--space-xs) var(--space-md);
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  cursor: pointer;
}
.retry:hover { border-color: var(--focus); color: var(--focus); }
.retry:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
</style>
