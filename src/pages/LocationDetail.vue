<template>
  <DetailPage
    ref="detail"
    :load="loadLocation"
    :reset="resetLocation"
    :not-found="!location"
    not-found-text="Sted ikke funnet."
    page-class="location-detail"
  >
    <template v-if="location">
      <LocationHeader
        :name="displayName"
        :slug="isCreate ? undefined : locationSlug"
        :lat="displayLat"
        :lng="displayLng"
      >
        <template #state><EntityStateMarker kind="location" /></template>
      </LocationHeader>

      <AdminViewTabs :key="published" v-model="mode" kind="location" :proposal-count="bundlesPanel.openBundles.value.length" />
      <WorkingCopyBar v-if="!isProposalPreview" :working="working" @done="onWorkingDone" />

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

      <LocationEditPane
        v-if="isAdmin"
        v-show="mode === 'edit'"
        ref="editPane"
        :slug="locationSlug"
        :location="location"
        :saved-sections="savedSections"
        :stay-entries="people"
        :stay-targets="stayTargets"
        :create-mode="isCreate"
        :pending-description="pendingDescription"
        :send="working.send"
        :pending-slug="working.state.newSlug"
        @saved-scalar="onScalarSaved"
        @saved-sections="onSectionsSaved"
        @created="onCreated"
      />

      <LocationViewPane
        v-show="mode !== 'proposals'"
        :lat="displayLat"
        :lng="displayLng"
        :slug="isCreate ? undefined : locationSlug"
        :preview-sections="previewSections"
        :events="events"
        :external-refs="externalRefs"
        :gallery-images="galleryImages"
        :people="people"
        :hide-editable="mode === 'edit'"
      />
    </template>
  </DetailPage>
</template>

<script setup lang="ts">
import EntityStateMarker from '../components/EntityStateMarker.vue'
import { computed, ref, useTemplateRef, inject, provide, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { provideChangeMarks } from '../composables/useChangeMarks.ts'
import { PublishElsewhereKey } from '../composables/publishElsewhere.ts'
import WorkingCopyBar from '../components/WorkingCopyBar.vue'
import { useLocationData, type LocationNode } from '../composables/useLocationData.ts'
import { LocationDataKey, ProposalPreviewKey } from '../composables/proposalDataInjection.ts'
import { useDetailCreateMode } from '../composables/useDetailCreateMode.ts'
import { useAuth } from '../composables/useAuth.ts'
import { useEntityBundles } from '../composables/useEntityBundles.ts'
import DetailPage from '../components/DetailPage.vue'
import AdminViewTabs from '../components/AdminViewTabs.vue'
import BundleReviewPanel from '../components/BundleReviewPanel.vue'
import type { Section } from '../components/SectionsEditor.vue'
import LocationHeader   from '../components/location/LocationHeader.vue'
import LocationEditPane from '../components/location/LocationEditPane.vue'
import LocationViewPane from '../components/location/LocationViewPane.vue'
import { LocationStaysStrategy } from '../components/relation/stayStrategies.ts'
import type { RelationTarget } from '../components/relation/RelationStrategy.ts'
import type { LocationDraft } from '../components/location/LocationScalarEditor.vue'

const { user } = useAuth()
const isAdmin = computed(() => user.value?.role === 'admin')

const { slug: locationSlug, isCreate, mode, pendingDescription, onCreated, clearPending } =
  useDetailCreateMode({ kind: 'location', pathPrefix: '/location' })

const bundlesPanel = useEntityBundles({
  kind:    'Location',
  slug:    locationSlug,
  isAdmin,
})
bundlesPanel.focusOnHash(mode)

function onSectionsSaved(sections: Section[]) {
  savedSections.value = sections
  clearPending()
}

const {
  location, savedSections,
  events, externalRefs, galleryImages, people,
  loadLocation, resetLocation,
  working,
} = inject(LocationDataKey, () => useLocationData(), true)

const route  = useRoute()
const router = useRouter()
const isProposalPreview = inject(ProposalPreviewKey, false)
const detail = useTemplateRef<{ refresh(): Promise<void> }>('detail')

/** Remounts the header after a publish, which may have published a draft. */
const published = ref(0)
async function onWorkingDone(slug: string) {
  published.value++
  if (slug !== locationSlug.value) await router.replace({ path: `/location/${slug}`, query: route.query, hash: route.hash })
  else await detail.value?.refresh()
}

provide(PublishElsewhereKey, computed(() => !isProposalPreview && working.state.pending))

provideChangeMarks({
  changes: () => isProposalPreview ? [] : working.state.changes,
  async undo(key) {
    const refused = await working.undo(key)
    // Someone else's save refuses the undo: the page then shows theirs.
    if (!refused || refused.moved) await detail.value?.refresh()
    return refused?.error ?? null
  },
})

// Person picker for the Personer editor — admins only, loaded once.
const stayTargets = ref<RelationTarget[]>([])
watch(isAdmin, async (admin) => {
  if (!admin || stayTargets.value.length) return
  try { stayTargets.value = await LocationStaysStrategy.fetchTargets() } catch { /* picker stays empty */ }
}, { immediate: true })

const editPane = useTemplateRef<{
  scalarDraft: LocationDraft | null
  scalarDirty: boolean
  descDraft:   Section[]
  descDirty:   boolean
} | null>('editPane')

function onScalarSaved(out: Partial<LocationNode>) {
  if (!location.value) return
  if (out.canonicalName !== undefined) location.value.canonicalName = out.canonicalName ?? ''
  if (out.lat           !== undefined) location.value.lat           = out.lat ?? null
  if (out.lng           !== undefined) location.value.lng           = out.lng ?? null
}

function pickCoord(field: 'lat' | 'lng', fallback: number | null | undefined): number | null {
  const ed = editPane.value
  if (ed?.scalarDirty && ed.scalarDraft) {
    const t = ed.scalarDraft[field].trim()
    if (!t) return null
    const n = Number(t)
    return Number.isFinite(n) ? n : null
  }
  return fallback ?? null
}

const displayName = computed(() => {
  const ed = editPane.value
  if (ed?.scalarDirty && ed.scalarDraft) return ed.scalarDraft.name
  return location.value?.canonicalName ?? ''
})
const displayLat = computed(() => pickCoord('lat', location.value?.lat))
const displayLng = computed(() => pickCoord('lng', location.value?.lng))

const previewSections = computed<Section[]>(() =>
  editPane.value?.descDirty ? editPane.value.descDraft : savedSections.value,
)
</script>
