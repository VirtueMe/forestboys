<template>
  <div class="event-panel">
    <div class="panel-header">
      <p v-if="displayDate" class="event-date">{{ formatDate(displayDate) }}</p>
      <h1 class="event-title">{{ displayName }}</h1>
      <p v-if="meta" class="event-meta">{{ meta }}</p>
    </div>

    <FailedParts v-if="allFailed.length" :parts="allFailed" @retry="retry" />

    <AdminViewTabs
      v-if="isAdmin" v-model="mode"
      kind="event"
      :slug="event.slug"
      :proposal-count="bundlesPanel.openBundles.value.length"
    />

    <template v-if="mode === 'proposals' && bundlesPanel.currentBundle.value">
      <BundleReviewPanel
        :key="bundlesPanel.currentBundle.value.bundleId"
        :bundle-id="bundlesPanel.currentBundle.value.bundleId"
        :older-bundle="bundlesPanel.olderBundle.value"
        :newer-bundle="bundlesPanel.newerBundle.value"
        @deleted="bundlesPanel.onBundleDeleted"
        @navigate="bundlesPanel.onBundleNavigate"
      />
    </template>

    <EventEditPane
      v-else-if="mode === 'edit' && neoEvent"
      :event="neoEvent"
      :saved-sections="savedSections"
      :data="relationsData"
      :demote-blockers="demoteBlockers"
      @saved-scalar="onSavedScalar"
      @kind-flipped="() => loadEditor(props.event.slug)"
      @slug-changed="newSlug => emit('event-renamed', { from: props.event.slug, to: newSlug })"
      @saved-sections="sections => savedSections = sections"
    />

    <template v-else>
      <!-- Beskrivelse -->
      <section v-if="event.description?.length" class="section">
        <h2 class="section-heading">Beskrivelse</h2>
        <!-- eslint-disable vue/no-v-html -->
        <div
          class="portable-text"
          @click.capture="handleInternalLinks"
          v-html="blocksToHtml(event.description)"
        ></div>
        <!-- eslint-enable vue/no-v-html -->
      </section>

      <!-- Sted (incident: AT) / Fra Sted (operation: FROM) -->
      <section v-if="event.locationFrom" class="section">
        <h2 class="section-heading">{{ event.kind === 'operation' ? 'Fra Sted' : 'Sted' }}</h2>
        <RouterLink :to="placeRoute(event.locationFrom.slug)" class="section-link">
          {{ event.locationFrom.title }}
        </RouterLink>
      </section>

      <!-- Til Sted — operation only -->
      <section v-if="event.kind === 'operation' && event.locationTo" class="section">
        <h2 class="section-heading">Til Sted</h2>
        <RouterLink :to="placeRoute(event.locationTo.slug)" class="section-link">
          {{ event.locationTo.title }}
        </RouterLink>
      </section>

      <!-- Base (incident: AT_STATION) / Stasjoner (operation: FROM/TO_STATION) -->
      <section v-if="event.stationFrom || event.stationTo" class="section">
        <h2 class="section-heading">{{ stationHeading }}</h2>
        <RouterLink v-if="event.stationFrom" :to="`/station/${event.stationFrom.slug}`" class="section-link">
          {{ event.stationFrom.title }}
        </RouterLink>
        <RouterLink v-if="event.kind === 'operation' && event.stationTo" :to="`/station/${event.stationTo.slug}`" class="section-link">
          {{ event.stationTo.title }}
        </RouterLink>
      </section>

      <!-- Deltakere -->
      <section v-if="event.people?.length" class="section">
        <h2 class="section-heading">Deltakere</h2>
        <div class="link-list">
          <RouterLink
            v-for="person in event.people"
            :key="person.slug"
            :to="`/person/${person.slug}`"
            class="section-link"
          >
            {{ person.name }}
          </RouterLink>
        </div>
      </section>

      <!-- Transportmiddel -->
      <section v-if="transportEntries.length" class="section">
        <h2 class="section-heading">Transportmiddel</h2>
        <div class="link-list">
          <div v-for="t in transportEntries" :key="t.targetSlug">
            <RouterLink :to="`/transport/${t.targetSlug}`" class="section-link">
              {{ t.targetName }}
            </RouterLink>
            <EventCrewList :entries="t.crew ?? []" />
          </div>
        </div>
      </section>

      <!-- Galleri -->
      <section v-if="event.gallery?.length" class="section">
        <h2 class="section-heading">Galleri</h2>
        <div class="carousel">
          <button v-if="event.gallery.length > 1" class="carousel-btn" @click="prevImage">&#x2039;</button>
          <img :src="currentImageUrl" :alt="`${event.title} bilde ${currentImageIndex + 1}`" class="carousel-img" />
          <button v-if="event.gallery.length > 1" class="carousel-btn" @click="nextImage">&#x203a;</button>
        </div>
        <p v-if="currentImageCaption" class="carousel-caption">{{ currentImageCaption }}</p>
        <p v-if="event.gallery.length > 1" class="carousel-count">
          {{ currentImageIndex + 1 }} / {{ event.gallery.length }}
        </p>
      </section>

      <!-- Nyttige lenker -->
      <section v-if="event.links?.length" class="section">
        <h2 class="section-heading">Nyttige lenker</h2>
        <div class="link-list">
          <SourceRow
            v-for="link in event.links"
            :id="link.sourceId"
            :key="link.link"
            :type="link.sourceType"
            :title="link.title"
          >
            <a
              :href="link.link"
              target="_blank"
              rel="noopener noreferrer"
              class="ext-link"
            >{{ link.title || link.link }} <span class="ext-icon" aria-hidden="true">↗</span></a>
          </SourceRow>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import EventCrewList from './event/EventCrewList.vue'
import SourceRow from './SourceRow.vue'
import { ref, computed, watch } from 'vue'
import { useRouter, RouterLink } from 'vue-router'
import { blocksToHtml } from '../utils/portableText.ts'
import { stationHeading as stationHeadingFor } from '../utils/stationHeading.ts'
import type { IdbEventDetail } from '../types/idb.ts'
import AdminViewTabs, { type AdminViewMode } from './AdminViewTabs.vue'
import BundleReviewPanel from './BundleReviewPanel.vue'
import EventEditPane from './event/EventEditPane.vue'
import type { EventRelationsData } from './event/EventRelations.vue'
import { useAuth } from '../composables/useAuth.ts'
import { usePlaceRoute } from '../composables/usePlaceRoute.ts'
import { useEventData } from '../composables/useEventData.ts'
import { provideFailedParts } from '../composables/useFailedParts.ts'
import FailedParts from './FailedParts.vue'
import { useEntityBundles } from '../composables/useEntityBundles.ts'

const props = defineProps<{
  event:        IdbEventDetail
  /** What the read view (`event`) could not load. */
  failedParts?: string[]
}>()
const emit  = defineEmits<{
  'select-event-slug': [slug: string]
  'select-date':       [date: string]
  // Rename, not navigation: the parent must re-key its caches before the
  // URL changes, or the new slug resolves to nothing.
  'event-renamed':     [move: { from: string; to: string }]
  'retry':             []
}>()

const { user } = useAuth()
const isAdmin = computed(() => user.value?.role === 'admin')
const placeRoute = usePlaceRoute()

// Neo4j event data — used for the edit form + Forslag tab. EventsView
// loads the read view via fetchEventDetailFromNeo4j into the `event` prop;
// this composable's loadEvent re-fetches richer relation context for editing.
const eventData = useEventData()
const {
  event: neoEvent,
  savedSections,
  personEntries, personTargets,
  subIncidentEntries, subIncidentTargets,
  subOperationEntries, subOperationTargets,
  opIncidentEntries, opIncidentTargets,
  inOperationEntries, inOperationTargets,
  orgEntries, orgTargets,
  unitEntries, unitTargets,
  transportEntries, transportTargets,
  fromLocationEntries, fromLocationTargets,
  toLocationEntries,   toLocationTargets,
  fromStationEntries,  fromStationTargets,
  toStationEntries,    toStationTargets,
  atLocationEntries,   atLocationTargets,
  atStationEntries,    atStationTargets,
  demoteBlockers,
  loadEvent,
} = eventData

// The editors' own lists. They are replaced only when a load is done, so a retry does not open the edit mode meanwhile.
const editorFailed = ref<string[]>([])
let currentLoad = 0
async function loadEditor(slug: string): Promise<void> {
  const mine = ++currentLoad
  let failed: string[]
  try {
    failed = await loadEvent(slug)
  } catch (e) {
    console.error('[EventPanel]', e)
    failed = ['redigeringsdata']
  }
  if (mine === currentLoad) editorFailed.value = failed
}
watch(() => props.event.slug, (slug) => { if (slug) void loadEditor(slug) }, { immediate: true })

// A part that failed comes back empty: it is named, and nothing may be saved from it (#530).
const allFailed = computed(() => [...new Set([...(props.failedParts ?? []), ...(isAdmin.value ? editorFailed.value : [])])])
provideFailedParts(() => allFailed.value)

function retry() {
  emit('retry')
  void loadEditor(props.event.slug)
}

const slugRef = computed(() => props.event.slug)
const bundlesPanel = useEntityBundles({
  // Known only once the event has loaded — null until then, so nothing is fetched as the wrong kind.
  kind: computed(() => neoEvent.value?.kind === 'operation' ? 'Operation' : neoEvent.value?.kind === 'incident' ? 'Incident' : null),
  slug: slugRef,
  isAdmin,
})

const mode = ref<AdminViewMode>('preview')
bundlesPanel.focusOnHash(mode)

const relationsData = computed<EventRelationsData>(() => ({
  person:       { entries: personEntries.value,        targets: personTargets.value        },
  subIncident:  { entries: subIncidentEntries.value,   targets: subIncidentTargets.value   },
  subOperation: { entries: subOperationEntries.value,  targets: subOperationTargets.value  },
  opIncident:   { entries: opIncidentEntries.value,    targets: opIncidentTargets.value    },
  inOperation:  { entries: inOperationEntries.value,   targets: inOperationTargets.value   },
  org:          { entries: orgEntries.value,            targets: orgTargets.value           },
  unit:         { entries: unitEntries.value,           targets: unitTargets.value          },
  transport:    { entries: transportEntries.value,     targets: transportTargets.value    },
  fromLocation: { entries: fromLocationEntries.value,   targets: fromLocationTargets.value  },
  toLocation:   { entries: toLocationEntries.value,     targets: toLocationTargets.value    },
  fromStation:  { entries: fromStationEntries.value,    targets: fromStationTargets.value   },
  toStation:    { entries: toStationEntries.value,      targets: toStationTargets.value     },
  atLocation:   { entries: atLocationEntries.value,     targets: atLocationTargets.value    },
  atStation:    { entries: atStationEntries.value,      targets: atStationTargets.value     },
}))

function onSavedScalar(out: { name?: string; date?: string | null }) {
  if (neoEvent.value) {
    if (out.name != null) neoEvent.value.canonicalName = out.name
    if (out.date !== undefined) neoEvent.value.date = out.date ?? null
  }
}

const displayName = computed(() => neoEvent.value?.canonicalName || props.event.title)
const displayDate = computed(() => neoEvent.value?.date || props.event.date || '')
const stationHeading = computed(() => stationHeadingFor(props.event.kind, props.event.stationFrom, props.event.stationTo))

const meta = computed(() => {
  const parts: string[] = []
  if (props.event.organization) parts.push(props.event.organization)
  if (props.event.district) parts.push(props.event.district)
  return parts.join(' · ') || null
})

const MONTHS = ['januar','februar','mars','april','mai','juni','juli','august','september','oktober','november','desember']

function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d}. ${MONTHS[m - 1]} ${y}`
}

// ── Gallery carousel ───────────────────────────────────────────
const router = useRouter()
const currentImageIndex = ref(0)
watch(() => props.event.slug, () => { currentImageIndex.value = 0 })

interface GalleryItem { url?: string | null; caption?: string | null }
function imageUrl(img: GalleryItem | undefined): string {
  return img?.url ?? ''
}
const currentImageUrl     = computed(() => imageUrl(props.event.gallery?.[currentImageIndex.value] as GalleryItem))
const currentImageCaption = computed(() => (props.event.gallery?.[currentImageIndex.value] as GalleryItem | undefined)?.caption ?? '')

function prevImage() {
  const len = props.event.gallery?.length ?? 0
  if (!len) return
  currentImageIndex.value = (currentImageIndex.value - 1 + len) % len
}
function nextImage() {
  const len = props.event.gallery?.length ?? 0
  if (!len) return
  currentImageIndex.value = (currentImageIndex.value + 1) % len
}

function handleInternalLinks(e: MouseEvent) {
  const link = (e.target as HTMLElement).closest('a.internal-link')
  if (link) {
    e.preventDefault()
    void router.push(link.getAttribute('href') ?? '/')
  }
}
</script>

<style scoped>
.event-panel {
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.panel-header {
  padding: var(--space-md) var(--space-lg) var(--space-sm);
  border-bottom: 1px solid var(--rule);
}

.event-date {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
  margin: 0 0 var(--space-xs);
}

.event-title {
  font-family: var(--font-serif);
  font-size: var(--size-h3);
  font-weight: 600;
  color: var(--ink);
  margin: 0 0 var(--space-xs);
  line-height: 1.3;
}

.event-meta {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
  margin: 0;
}

/* ── Section ──────────────────────────────────────────────── */
.section {
  border-top: 1px solid var(--rule);
  padding: var(--space-md) var(--space-lg);
}
.section-heading {
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: var(--tracking-caps);
  color: var(--muted);
  margin: 0 0 var(--space-sm);
}


/* ── Links ────────────────────────────────────────────────── */
.link-list { display: flex; flex-direction: column; gap: var(--space-xs); }

.section-link {
  display: block;
  font-family: var(--font-sans);
  font-size: var(--size-body-ui);
  color: var(--faded-red);
  text-decoration: none;
  padding: 2px 0;
}
.section-link:hover { text-decoration: underline; }

.ext-link {
  display: block;
  font-family: var(--font-sans);
  font-size: var(--size-body-ui);
  color: var(--faded-red);
  text-decoration: none;
  padding: 2px 0;
  overflow-wrap: anywhere;
}
.ext-link:hover { text-decoration: underline; }
.ext-icon { font-size: 0.85em; opacity: 0.6; }

/* ── Carousel ─────────────────────────────────────────────── */
.carousel {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}
.carousel-img {
  flex: 1;
  width: 100%;
  max-height: 320px;
  object-fit: contain;
  display: block;
  border-radius: var(--radius-md);
  background: var(--paper-sunken);
}
.carousel-btn {
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: 50%;
  width: 32px;
  height: 32px;
  font-size: 18px;
  color: var(--ink-soft);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  line-height: 1;
}
.carousel-btn:hover { color: var(--faded-red); border-color: var(--faded-red); }
.carousel-caption {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
  text-align: center;
  margin: var(--space-sm) 0 0;
  font-style: italic;
}
.carousel-count {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
  text-align: center;
  margin: var(--space-xs) 0 0;
}

</style>
